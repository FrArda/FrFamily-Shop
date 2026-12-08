import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
import { readFile, writeFile, mkdir, rename } from "node:fs/promises";
import path from "node:path";
import {
  createShopOrder,
  finishShopOrder,
  rejectShopOrder,
  createSupportTicket,
  createSupportTicketDetailed,
  addSupportMessage,
  getUserShopOrders,
  getUserCoinHistory,
  getUserSupportTickets,
  getSupportRoleIds,
  getSupportTeamTickets,
  getSupportTicket,
  requestSupportTeam,
  updateSupportTicketStatus,
  sendSupportMessageToOwner,
  notifySupportTeamNewTicket,
  notifyFrArdaSupportEscalation,
  generateShopSupportReply,
  discordApi,
  getShopCoins,
  runEconomyWebCommand,
  recordShopLogin,
  getShopAdminSnapshot,
  FRARDA_OWNER_ID,
  loadShopState,
  shopEffectivePrice,
  shopPriceForRole,
  shopRoles,
  SHOP_BASE_PRODUCTS,
  getShopProductOverrides,
  getShopProductOverride,
  upsertShopProduct,
  deleteShopProduct,
  shopMaintenance,
  decrementShopProductStock,
  getVipPurchaseUrl,
  setVipPurchaseUrl,
  setSupportRoleIds,
} from "../bot";

const router = Router();
const SESSION_TTL = 24 * 60 * 60 * 1000;
const STATE_TTL = 10 * 60 * 1000;
const ADMIN_SESSION_TTL = 60 * 60 * 1000;
const ADMIN_LOGIN_WINDOW = 15 * 60 * 1000;
const ADMIN_LOGIN_MAX_ATTEMPTS = 5;
const activeRolePurchases = new Set<string>();
const adminLoginAttempts = new Map<string, { count: number; resetAt: number; blockedUntil: number }>();
const supportRoleAccessCache = new Map<string, { allowed: boolean; isOwner: boolean; expiresAt: number }>();
const SUPPORT_ROLE_ACCESS_TTL_MS = 30_000;

const economyChatFile = path.join(process.env.SHOP_DATA_DIR?.trim() || path.join(process.cwd(), "data"), "economy-chat.json");
type EconomyChatMessage = { id: string; userId: string; username: string; avatar: string; body: string; createdAt: string; editedAt?: string };
const chatSendTimes = new Map<string, number>();
const slotPlayTimes = new Map<string, number>();
let chatQueue: Promise<void> = Promise.resolve();
async function readEconomyChat(): Promise<Record<string, EconomyChatMessage[]>> {
  try { const raw = await readFile(economyChatFile, "utf8"); const data = JSON.parse(raw); return data && typeof data === "object" ? data : {}; }
  catch { return {}; }
}
async function writeEconomyChat(data: Record<string, EconomyChatMessage[]>) {
  chatQueue = chatQueue.then(async () => { await mkdir(path.dirname(economyChatFile), { recursive: true }); const temp = `${economyChatFile}.tmp`; await writeFile(temp, JSON.stringify(data), "utf8"); await rename(temp, economyChatFile); });
  await chatQueue;
}
function noMentions(value: string) { return value.replace(/@/g, "＠").replace(/<@!?&?\d+>/g, ""); }
function publicChatUser(user: any) {
  const id = String(user?.id ?? ""); const hash = String(user?.avatar ?? "");
  return { id, username: String(user?.global_name || user?.username || "Discord üyesi").slice(0, 64), avatar: hash ? `https://cdn.discordapp.com/avatars/${id}/${hash}.${hash.startsWith("a_") ? "gif" : "png"}?size=64` : "" };
}


// OAuth state must survive Render hibernation/restarts. Keep it self-contained
// and signed instead of storing it only in process memory.
function oauthStateSecret() {
  return process.env.DISCORD_CLIENT_SECRET?.trim() || "";
}

function createOAuthState(next = "/shop/") {
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/shop/";
  const nonce = `${crypto.randomBytes(24).toString("hex")}~${Buffer.from(safeNext).toString("base64url")}`;
  const payload = `${Date.now()}.${nonce}`;
  const secret = oauthStateSecret();
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function verifyOAuthState(state: string) {
  const parts = state.split(".");
  if (parts.length !== 3) return false;
  const [createdAtRaw, nonce, signature] = parts;
  const createdAt = Number(createdAtRaw);
  const secret = oauthStateSecret();
  if (!secret || !createdAt || !nonce || !signature) return false;
  if (Date.now() - createdAt < 0 || Date.now() - createdAt > STATE_TTL) return false;
  const payload = `${createdAtRaw}.${nonce}`;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

function shopUrl() {
  return (process.env.PUBLIC_BASE_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || process.env.FR_SHOP_ACTIVITY_URL?.trim() || "http://localhost:5173").replace(/\/$/, "");
}

function apiBase(req: Request) {
  return `${req.protocol}://${req.get("host")}`;
}

function discordAvatarUrl(user: any, size = 128) {
  const id = String(user?.id ?? "");
  const hash = String(user?.avatar ?? "");
  if (!id) return "";
  if (hash) {
    const extension = hash.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${id}/${hash}.${extension}?size=${size}`;
  }
  try {
    const index = Number((BigInt(id) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  } catch {
    return "https://cdn.discordapp.com/embed/avatars/0.png";
  }
}

function discordShopUser(user: any) {
  const username = String(user?.username || "discord-user");
  return {
    id: String(user?.id ?? ""),
    name: String(user?.global_name || user?.username || "Discord Kullanıcısı"),
    tag: `@${username}`,
    avatar: discordAvatarUrl(user),
  };
}

function isVipShopRole(role: any) {
  return String(role?.name ?? "")
    .toLocaleUpperCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]/g, "") === "FRVIP";
}

function createSession(user: any, guildId: string, guildPermissions?: string | number) {
  const payload = JSON.stringify({
    user,
    guildId: String(guildId),
    guildPermissions: String(guildPermissions ?? ""),
    expiresAt: Date.now() + SESSION_TTL,
  });
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  const secret = oauthStateSecret();
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function sessionFrom(req: Request) {
  const header = String(req.headers.authorization || "");
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const [encoded, signature] = token.split(".");
  const secret = oauthStateSecret();
  if (!encoded || !signature || !secret) return null;
  const expected = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  try {
    const session = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!session?.user?.id || !session?.guildId || Number(session.expiresAt) < Date.now()) return null;
    return session as { user: any; guildId: string; guildPermissions?: string; expiresAt: number };
  } catch {
    return null;
  }
}

function isFrArdaOwner(session: ReturnType<typeof sessionFrom>) {
  return Boolean(session && String(session.user.id) === FRARDA_OWNER_ID);
}

async function canManageShop(session: ReturnType<typeof sessionFrom>) {
  if (!session) return false;
  if (isFrArdaOwner(session)) return true;
  try {
    const permissions = BigInt(String(session.guildPermissions ?? "0"));
    if ((permissions & (1n << 3n)) !== 0n || (permissions & (1n << 5n)) !== 0n) return true;
    // OAuth guild permissions can be stale/empty. Discord's guild owner is the
    // authoritative fallback, which also fixes the owner being locked out of
    // the panel after a session was created with incomplete permissions.
    const guild = await discordApi(`/guilds/${session.guildId}`);
    return String((guild as any)?.owner_id ?? "") === String(session.user.id);
  } catch {
    return false;
  }
}

async function supportTeamAccess(session: NonNullable<ReturnType<typeof sessionFrom>>) {
  const userId = String(session.user.id);
  if (isFrArdaOwner(session)) return { allowed: true, isOwner: true };
  await loadShopState();
  const roleIds = getSupportRoleIds(session.guildId);
  if (!roleIds.length) return { allowed: false, isOwner: false };

  const cacheKey = `${session.guildId}:${userId}`;
  const cached = supportRoleAccessCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached;
  try {
    const member = await discordApi(`/guilds/${session.guildId}/members/${userId}`);
    const memberRoles = new Set(Array.isArray((member as any)?.roles) ? (member as any).roles.map(String) : []);
    const result = {
      allowed: roleIds.some((roleId) => memberRoles.has(roleId)),
      isOwner: false,
      expiresAt: Date.now() + SUPPORT_ROLE_ACCESS_TTL_MS,
    };
    supportRoleAccessCache.set(cacheKey, result);
    return result;
  } catch {
    return { allowed: false, isOwner: false };
  }
}

function clearSupportRoleAccessCache(guildId: string) {
  for (const key of supportRoleAccessCache.keys()) {
    if (key.startsWith(`${guildId}:`)) supportRoleAccessCache.delete(key);
  }
}

function safeSecretEqual(candidate: string, expected: string) {
  const candidateBuffer = Buffer.from(candidate);
  const expectedBuffer = Buffer.from(expected);
  return candidateBuffer.length > 0
    && candidateBuffer.length === expectedBuffer.length
    && crypto.timingSafeEqual(candidateBuffer, expectedBuffer);
}

function createAdminSession() {
  const secret = oauthStateSecret();
  if (!secret) return "";
  const encoded = Buffer.from(JSON.stringify({
    expiresAt: Date.now() + ADMIN_SESSION_TTL,
    nonce: crypto.randomBytes(18).toString("base64url"),
  }), "utf8").toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(`shop-admin:${encoded}`).digest("base64url");
  return `${encoded}.${signature}`;
}

function hasAdminSession(req: Request) {
  const token = String(req.headers["x-shop-admin-session"] ?? "");
  const [encoded, signature] = token.split(".");
  const secret = oauthStateSecret();
  if (!encoded || !signature || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(`shop-admin:${encoded}`).digest("base64url");
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return false;
  try {
    return Number(JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))?.expiresAt) > Date.now();
  } catch {
    return false;
  }
}

function validatePurchaseUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return "";
    return url.toString();
  } catch {
    return "";
  }
}

async function discordOAuth(path: string, init: RequestInit = {}) {
  const r = await fetch(`https://discord.com/api/v10${path}`, {
    ...init,
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...(init.headers || {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Discord OAuth ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// A bot token cannot use /users/@me/guilds. Use the user's OAuth guild list,
// then verify each candidate against the bot's own guild access.
async function findShopGuild(userGuilds: any[]) {
  const configuredGuildId = process.env.FR_SHOP_GUILD_ID?.trim();
  const candidates = Array.isArray(userGuilds) ? userGuilds : [];
  const selectedCandidate = configuredGuildId
    ? candidates.find((guild: any) => String(guild.id) === configuredGuildId)
    : null;

  if (configuredGuildId && !selectedCandidate) return null;

  const botUser = await discordApi("/users/@me") as any;
  if (!botUser?.id) throw new Error("Bot kullanıcı kimliği alınamadı.");
  const orderedCandidates = selectedCandidate ? [selectedCandidate] : candidates;

  for (const guild of orderedCandidates) {
    const guildId = String(guild?.id || "");
    if (!guildId) continue;
    try {
      const botGuild = await discordApi(`/guilds/${guildId}`) as any;
      if (String(botGuild?.id || "") === guildId) return guild;
    } catch {
      // The bot cannot access this guild; try the next guild from OAuth.
    }
  }
  return null;
}

function redirectUri(req: Request) {
  return process.env.FR_SHOP_OAUTH_REDIRECT_URI?.trim() || `${apiBase(req)}/api/shop/auth/callback`;
}

router.get("/shop/activity-config", (_req, res) => {
  const clientId = process.env.DISCORD_CLIENT_ID?.trim();
  if (!clientId) return res.status(500).json({ error: "discord_client_id_not_configured" });
  return res.json({ clientId });
});

router.post("/shop/auth/activity", async (req, res) => {
  try {
    const clientId = process.env.DISCORD_CLIENT_ID?.trim();
    const clientSecret = process.env.DISCORD_CLIENT_SECRET?.trim();
    const code = String(req.body?.code || "");
    if (!clientId || !clientSecret) {
      return res.status(500).json({ error: "discord_oauth_not_configured" });
    }
    if (!code) return res.status(400).json({ error: "missing_code" });

    const token = await discordOAuth("/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code,
      }),
    });

    const user = await discordOAuth("/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const userGuilds = await discordOAuth("/users/@me/guilds", {
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    const profile = discordShopUser(user);
    const selected = await findShopGuild(userGuilds);

    if (!selected) {
      return res.status(403).json({
        error: "no_shop_guild",
        message: "Discord hesabın ile mağaza botunun ortak sunucusu bulunamadı. Botun doğru sunucuda olduğundan ve FR_SHOP_GUILD_ID ayarının doğru olduğundan emin olun.",
        user: profile,
      });
    }

    const sessionToken = createSession(user, String(selected.id), selected.permissions);
    await recordShopLogin(String(selected.id), user);

    return res.json({
      session: sessionToken,
      access_token: String(token.access_token),
      user: profile,
      guildId: String(selected.id),
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "activity_auth_failed", message: error instanceof Error ? error.message : "unknown_error" });
  }
});

router.get("/shop/auth/discord", (req, res) => {
  const clientId = process.env.DISCORD_CLIENT_ID?.trim();
  const clientSecret = process.env.DISCORD_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return res.status(500).send("Discord OAuth için DISCORD_CLIENT_ID ve DISCORD_CLIENT_SECRET gerekli.");
  const state = createOAuthState(String(req.query.next || "/shop/"));
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri(req));
  url.searchParams.set("scope", "identify guilds");
  url.searchParams.set("state", state);
  res.redirect(url.toString());
});

router.get("/shop/auth/callback", async (req, res) => {
  try {
    const state = String(req.query.state || "");
    if (!verifyOAuthState(state)) return res.status(400).send("OAuth oturumu geçersiz veya süresi dolmuş.");
    const code = String(req.query.code || "");
    if (!code) return res.status(400).send("Discord yetkilendirme kodu bulunamadı.");

    const token = await discordOAuth("/oauth2/token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID!.trim(),
        client_secret: process.env.DISCORD_CLIENT_SECRET!.trim(),
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(req),
      }),
    });
    const user = await discordOAuth("/users/@me", { headers: { Authorization: `Bearer ${token.access_token}` } });
    const userGuilds = await discordOAuth("/users/@me/guilds", { headers: { Authorization: `Bearer ${token.access_token}` } });
    const selected = await findShopGuild(userGuilds);
    if (!selected) return res.status(403).send("Discord hesabın ile mağaza botunun ortak sunucusu bulunamadı. Botun doğru sunucuda olduğundan ve FR_SHOP_GUILD_ID ayarının doğru olduğundan emin olun.");

    const sessionToken = createSession(user, String(selected.id), selected.permissions);
    await recordShopLogin(String(selected.id), user);
    const stateParts = state.split(".");
    const encodedNext = String(stateParts[1] || "").split("~")[1] || "";
    let next = "/shop/";
    try {
      const decodedNext = Buffer.from(encodedNext, "base64url").toString("utf8");
      if (decodedNext.startsWith("/") && !decodedNext.startsWith("//")) next = decodedNext;
    } catch {
      next = "/shop/";
    }
    res.redirect(`${shopUrl()}${next}#session=${encodeURIComponent(sessionToken)}`);
  } catch (error) {
    console.error(error);
    res.status(500).send("Discord ile giriş sırasında hata oluştu.");
  }
});

router.get("/shop/catalog", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ loginUrl: `${apiBase(req)}/api/shop/auth/discord` });
  await loadShopState();
  await recordShopLogin(session.guildId, session.user);
  const roles = await shopRoles(session.guildId);
  const catalogProduct = (product: any) => {
    const saved = getShopProductOverride(session.guildId, product.id);
    const originalPrice = Number(saved?.price ?? product.price);
    return {
      ...product,
      ...(saved ?? {}),
      originalPrice,
      price: shopEffectivePrice(session.guildId, originalPrice),
    };
  };
  const products = roles.filter((role: any) => !isVipShopRole(role)).map((role: any) => catalogProduct({
    id: `role:${role.id}`,
    name: String(role.name),
    category: "Roller",
    price: shopPriceForRole(role, session.guildId),
    icon: "crown-purple",
    description: "FR Family sunucusunda satın alınabilir rol.",
    roleId: String(role.id),
  })).filter((product: any) => product.active !== false);
  products.push(
    catalogProduct({ id: "special-role", name: "Özel Rol", category: "Özel Rol", price: 10_000, icon: "role-special", description: "Sana özel bir rol talebi oluştur.", roleId: "" }),
    ...SHOP_BASE_PRODUCTS.map((item) => catalogProduct({ ...item, roleId: "" })).filter((product: any) => product.active !== false),
    ...getShopProductOverrides(session.guildId)
      .filter((item) => !item.id.startsWith("role:") && !SHOP_BASE_PRODUCTS.some((base) => base.id === item.id) && item.id !== "special-role" && item.active !== false)
      .map(catalogProduct),
  );
  const balance = getShopCoins(session.guildId, String(session.user.id));
  const maintenance = shopMaintenance(session.guildId);
  const campaignActive = Boolean(shopEffectivePrice(session.guildId, 100) < 100);
  let guildInfo: any = { id: session.guildId, name: "Discord Sunucusu" };
  try { const remoteGuild = await discordApi(`/guilds/${session.guildId}`); if (remoteGuild && typeof remoteGuild === "object") guildInfo = { id: session.guildId, name: String((remoteGuild as any).name || "Discord Sunucusu"), icon: (remoteGuild as any).icon || "", iconUrl: (remoteGuild as any).icon ? `https://cdn.discordapp.com/icons/${session.guildId}/${(remoteGuild as any).icon}.${String((remoteGuild as any).icon).startsWith("a_") ? "gif" : "png"}?size=128` : "/assets/server-logo.gif" }; } catch { /* Use the server's bundled logo fallback. */ }
  res.json({
    products,
    balance,
    campaign: campaignActive ? { discount: getShopAdminSnapshot(session.guildId).activeCampaign?.discount ?? 0, expiresAt: getShopAdminSnapshot(session.guildId).activeCampaign?.expiresAt ?? null } : null,
    user: { ...discordShopUser(session.user), isOwner: await canManageShop(session) },
    guild: guildInfo,
    vipPurchaseUrl: getVipPurchaseUrl(session.guildId),
    maintenance,
  });
});

router.get("/shop/members", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  const query = String(req.query.query ?? "").trim().slice(0, 100);
  if (query.length < 2) return res.json({ members: [] });
  try {
    const found = await discordApi(
      `/guilds/${session.guildId}/members/search?query=${encodeURIComponent(query)}&limit=50`,
    );
    const members = (Array.isArray(found) ? found : [])
      .filter((member: any) => member?.user?.id && !member.user.bot && String(member.user.id) !== String(session.user.id))
      .map((member: any) => ({
        id: String(member.user.id),
        name: String(member.nick || member.user.global_name || member.user.username || "Discord üyesi"),
        username: String(member.user.username || "discord-user"),
      }));
    return res.json({ members });
  } catch (error) {
    console.warn("Sunucu üyesi araması başarısız", error);
    return res.status(503).json({ error: "member_search_unavailable" });
  }
});

router.post("/shop/admin/auth", (req, res) => {
  res.setHeader("Cache-Control", "no-store, private");
  if (process.env.NODE_ENV === "production" && !req.secure) {
    return res.status(426).json({ error: "https_required" });
  }
  const origin = req.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== req.get("host")) return res.status(403).json({ error: "same_origin_required" });
    } catch {
      return res.status(403).json({ error: "same_origin_required" });
    }
  }
  const expectedPassword = process.env.SHOP_ADMIN_PASSWORD ?? "";
  if (!expectedPassword || !oauthStateSecret()) {
    return res.status(503).json({ error: "admin_password_not_configured" });
  }

  const ip = String(req.ip || req.socket.remoteAddress || "unknown");
  const now = Date.now();
  if (adminLoginAttempts.size > 5_000) {
    for (const [attemptIp, state] of adminLoginAttempts) {
      if (state.resetAt <= now && state.blockedUntil <= now) adminLoginAttempts.delete(attemptIp);
    }
  }
  let attempts = adminLoginAttempts.get(ip);
  if (!attempts || attempts.resetAt <= now && attempts.blockedUntil <= now) {
    attempts = { count: 0, resetAt: now + ADMIN_LOGIN_WINDOW, blockedUntil: 0 };
    adminLoginAttempts.set(ip, attempts);
  }
  if (attempts.blockedUntil > now) {
    res.setHeader("Retry-After", String(Math.ceil((attempts.blockedUntil - now) / 1000)));
    return res.status(429).json({ error: "too_many_attempts" });
  }

  const password = String(req.body?.password ?? "");
  if (!safeSecretEqual(password, expectedPassword)) {
    attempts.count += 1;
    if (attempts.count >= ADMIN_LOGIN_MAX_ATTEMPTS) {
      attempts.blockedUntil = now + ADMIN_LOGIN_WINDOW;
      res.setHeader("Retry-After", String(Math.ceil(ADMIN_LOGIN_WINDOW / 1000)));
      return res.status(429).json({ error: "too_many_attempts" });
    }
    return res.status(401).json({ error: "invalid_admin_password" });
  }

  adminLoginAttempts.delete(ip);
  return res.json({ adminSession: createAdminSession(), expiresIn: ADMIN_SESSION_TTL });
});

router.get("/shop/admin", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  if (!hasAdminSession(req)) return res.status(401).json({ error: "admin_password_required" });
  if (!await canManageShop(session)) return res.status(403).json({ error: "manager_only" });
  await loadShopState();
  const roles = await shopRoles(session.guildId);
  const roleProducts = roles.map((role: any) => {
    const id = `role:${role.id}`;
    const saved = getShopProductOverride(session.guildId, id);
    return {
      id,
      roleId: String(role.id),
      name: String(saved?.name ?? role.name),
      category: String(saved?.category ?? "Roller"),
      price: Number(saved?.price ?? shopPriceForRole(role, session.guildId)),
      icon: String(saved?.icon ?? "crown-purple"),
      description: String(saved?.description ?? "FR Family sunucusunda satın alınabilir rol."),
      imageUrl: saved?.imageUrl ?? "",
       active: saved?.active !== false,
       stock: saved?.stock ?? null,
    };
  });
  const baseProducts = SHOP_BASE_PRODUCTS.map((item) => ({ ...item, ...(getShopProductOverride(session.guildId, item.id) ?? {}) }));
  const customProducts = getShopProductOverrides(session.guildId).filter((item) => !item.id.startsWith("role:") && !SHOP_BASE_PRODUCTS.some((base) => base.id === item.id) && item.id !== "special-role");
  res.json({ ...getShopAdminSnapshot(session.guildId), maintenance: shopMaintenance(session.guildId), products: [
    { id: "special-role", name: "Özel Rol", category: "Özel Rol", price: 10_000, icon: "role-special", description: "Sana özel rol talebi.", active: true, ...(getShopProductOverride(session.guildId, "special-role") ?? {}) },
    ...baseProducts,
    ...customProducts,
    ...roleProducts,
  ], roles: roles.map((role: any) => ({
    id: String(role.id),
    name: String(role.name),
    position: Number(role.position ?? 0),
    color: Number(role.color ?? 0),
    icon: role.icon ? `https://cdn.discordapp.com/role-icons/${role.id}/${role.icon}.png?size=64` : "",
    emoji: String(role.unicode_emoji?.name ?? ""),
  })), vipPurchaseUrl: getVipPurchaseUrl(session.guildId), supportRoleIds: getSupportRoleIds(session.guildId), isFrArdaOwner: isFrArdaOwner(session) });
});

router.post("/shop/admin/orders/:orderId/complete", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  if (!hasAdminSession(req)) return res.status(401).json({ error: "admin_password_required" });
  if (!await canManageShop(session)) return res.status(403).json({ error: "manager_only" });
  await loadShopState();
  const completed = await finishShopOrder(session.guildId, String(req.params.orderId));
  if (!completed) return res.status(409).json({ error: "order_not_pending" });
  return res.json({ success: true, status: "tamamlandi" });
});

router.post("/shop/admin/orders/:orderId/cancel", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  if (!hasAdminSession(req)) return res.status(401).json({ error: "admin_password_required" });
  if (!await canManageShop(session)) return res.status(403).json({ error: "manager_only" });
  await loadShopState();
  const cancelled = await rejectShopOrder(session.guildId, String(req.params.orderId), "manager");
  if (!cancelled) return res.status(409).json({ error: "order_not_pending" });
  return res.json({ success: true, status: "iptal" });
});

router.put("/shop/admin/vip-link", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  if (!hasAdminSession(req)) return res.status(401).json({ error: "admin_password_required" });
  if (!await canManageShop(session)) return res.status(403).json({ error: "manager_only" });
  const rawUrl = String(req.body?.url ?? "").trim();
  const normalizedUrl = rawUrl ? validatePurchaseUrl(rawUrl) : "";
  if (rawUrl && !normalizedUrl) return res.status(400).json({ error: "invalid_vip_purchase_url" });
  await loadShopState();
  if (!await setVipPurchaseUrl(session.guildId, normalizedUrl)) {
    return res.status(500).json({ error: "vip_purchase_url_save_failed" });
  }
  return res.json({ success: true, vipPurchaseUrl: normalizedUrl });
});

router.put("/shop/admin/support-roles", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  if (!hasAdminSession(req)) return res.status(401).json({ error: "admin_password_required" });
  if (!isFrArdaOwner(session)) return res.status(403).json({ error: "owner_only" });
  await loadShopState();

  const rawRoleIds = req.body?.roleIds;
  if (!Array.isArray(rawRoleIds)) return res.status(400).json({ error: "role_ids_required" });
  const roleIds = [...new Set(rawRoleIds.map((value: unknown) => String(value).trim()).filter(Boolean))];
  if (roleIds.length > 20 || roleIds.some((id) => !/^\d{17,20}$/.test(id) || id === session.guildId)) {
    return res.status(400).json({ error: "invalid_role_ids" });
  }

  let guildRoles: any;
  try {
    guildRoles = await discordApi(`/guilds/${session.guildId}/roles`);
  } catch {
    return res.status(503).json({ error: "discord_roles_unavailable" });
  }
  if (!Array.isArray(guildRoles)) return res.status(503).json({ error: "discord_roles_unavailable" });
  const knownRoleIds = new Set(guildRoles.map((role: any) => String(role?.id ?? "")));
  if (roleIds.some((roleId) => !knownRoleIds.has(roleId))) {
    return res.status(400).json({ error: "role_not_in_guild" });
  }
  if (!await setSupportRoleIds(session.guildId, roleIds)) {
    return res.status(500).json({ error: "support_roles_save_failed" });
  }
  clearSupportRoleAccessCache(session.guildId);
  return res.json({ success: true, supportRoleIds: getSupportRoleIds(session.guildId) });
});

router.put("/shop/admin/products", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  if (!hasAdminSession(req)) return res.status(401).json({ error: "admin_password_required" });
  if (!await canManageShop(session)) return res.status(403).json({ error: "manager_only" });
  await loadShopState();
  const body = req.body ?? {};
  const id = String(body.id ?? "").trim() || `custom-${Date.now().toString(36)}`;
  if (!String(body.name ?? "").trim() || !String(body.category ?? "").trim()) return res.status(400).json({ error: "name_and_category_required" });
  const product = await upsertShopProduct(session.guildId, {
    id,
    name: String(body.name),
    category: String(body.category),
    price: Number(body.price),
    icon: String(body.icon || "crown-purple"),
    description: String(body.description || ""),
    imageUrl: String(body.imageUrl || "").trim(),
    featured: Boolean(body.featured),
    roleId: String(body.roleId || "").trim() || undefined,
    active: body.active !== false,
    stock: body.stock === "" || body.stock == null ? null : Math.max(0, Math.floor(Number(body.stock) || 0)),
  });
  res.json({ product });
});

router.delete("/shop/admin/products/:productId", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  if (!hasAdminSession(req)) return res.status(401).json({ error: "admin_password_required" });
  if (!await canManageShop(session)) return res.status(403).json({ error: "manager_only" });
  await loadShopState();
  const deleted = await deleteShopProduct(session.guildId, req.params.productId);
  res.json({ deleted });
});

router.get("/shop/orders", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  await loadShopState();
  res.json({ orders: getUserShopOrders(session.guildId, String(session.user.id)) });
});

router.get("/shop/coin-history", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  await loadShopState();
  res.json({ entries: getUserCoinHistory(session.guildId, String(session.user.id)) });
});

router.get("/shop/support", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  // Support conversations are private per Discord user. Prevent a cached
  // response from appearing when the Activity is opened by another account.
  res.setHeader("Cache-Control", "no-store, private");
  await loadShopState();
  const access = await supportTeamAccess(session);
  res.json({
    tickets: getUserSupportTickets(session.guildId, String(session.user.id)),
    teamAccess: access.allowed,
    isFrArdaOwner: access.isOwner,
    teamTickets: access.allowed ? getSupportTeamTickets(session.guildId) : [],
  });
});

router.post("/shop/support", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  await loadShopState();
  if (shopMaintenance(session.guildId).active) return res.status(503).json({ error: "shop_maintenance" });
  const subject = String(req.body?.subject || "").trim();
  if (subject.length < 5) return res.status(400).json({ error: "subject_too_short" });
  try {
    const userId = String(session.user.id);
    const userName = String(session.user.global_name ?? session.user.username ?? "Kullanıcı");
    const creation = await createSupportTicketDetailed(session.guildId, session.user, subject, {
      authorId: userId,
      authorName: userName,
      body: subject,
    });
    if (!creation) return res.status(503).json({ error: "support_ticket_save_failed" });
    const { ticket, created } = creation;
    // Re-opening the support screen while a ticket is active should focus the
    // existing conversation, not append the new subject as a duplicate message.
    if (!created) return res.json({ ticket, existing: true });

    // The ticket and its first customer message are persisted before any external
    // AI/Discord calls. Return immediately so a slow provider cannot block opening
    // the support conversation in the Activity.
    res.json({ ticket, aiReplyPending: true, supportTeamNotificationPending: true });
    void (async () => {
      try {
        const [aiReplyResult, notificationResult] = await Promise.allSettled([
          generateShopSupportReply(session.guildId, session.user, subject, ticket.messages),
          notifySupportTeamNewTicket(ticket, shopUrl()),
        ]);
        const aiReply = aiReplyResult.status === "fulfilled" ? aiReplyResult.value : null;
        await addSupportMessage(
          ticket.id,
          "frarda-ai",
          "FrFamily Shop",
          aiReply ?? "Yapay zekâ şu anda otomatik yanıt veremiyor. Destek ekibi talebini görebilir ve buradan yanıtlayabilir.",
        );
        if (notificationResult.status === "rejected") {
          console.warn("Destek ekibi DM bildirimi tamamlanamadı", notificationResult.reason);
        }
      } catch (backgroundError) {
        console.warn("Destek talebi arka plan işlemi tamamlanamadı", backgroundError);
      }
    })();
  } catch (error) {
    res.status(500).json({ error: "support_create_failed", message: error instanceof Error ? error.message : "unknown_error" });
  }
});

router.post("/shop/support/:ticketId/messages", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  res.setHeader("Cache-Control", "no-store, private");
  await loadShopState();
  if (shopMaintenance(session.guildId).active) return res.status(503).json({ error: "shop_maintenance" });
  const body = String(req.body?.body || "").trim();
  const ticket = getUserSupportTickets(session.guildId, String(session.user.id)).find((item) => item.id === req.params.ticketId);
  if (!ticket) return res.status(404).json({ error: "ticket_not_found" });
  if (!["bekliyor", "acik"].includes(ticket.status)) return res.status(423).json({ error: "ticket_locked_for_customer" });
  if (body.length < 1) return res.status(400).json({ error: "message_empty" });
  const updated = await addSupportMessage(ticket.id, String(session.user.id), ticket.username, body);
  if (!updated) return res.status(ticket.status === "kapali" ? 409 : 503).json({ error: ticket.status === "kapali" ? "ticket_closed" : "support_message_save_failed" });

  // Müşteri açıkça talebin kapatılmasını isterse bunu AI yanıtına bırakma:
  // talebi doğrudan kapat ve arayüze kapalı durumunu döndür.
  const closeRequest = /\b(?:talebimi|talebi|destek talebimi|destek talebi|konuyu)\s*(?:artık\s*)?(?:kapat|sonlandır)\w*|\bkapatabilirsin\b/i.test(body);
  if (closeRequest) {
    const closed = await updateSupportTicketStatus(
      session.guildId,
      ticket.id,
      "kapali",
      String(session.user.id),
      String(session.user.global_name ?? session.user.username ?? ticket.username),
    );
    if (!closed) return res.status(503).json({ error: "ticket_close_failed" });
    return res.json({ ticket: closed, ticketClosed: true });
  }

  if (ticket.status === "acik") return res.json({ ticket: updated });
  const aiReply = await generateShopSupportReply(session.guildId, session.user, ticket.subject, updated.messages);
  const withAiReply = await addSupportMessage(
    ticket.id,
    "frarda-ai",
    "FrFamily Shop",
    aiReply ?? "Yapay zekâ şu anda otomatik yanıt veremiyor. Destek ekibi talebini görebilir ve buradan yanıtlayabilir.",
  );
  res.json({ ticket: withAiReply ?? updated, aiReplySaved: Boolean(withAiReply) });
});

router.post("/shop/support/:ticketId/escalate", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  await loadShopState();
  const ticket = getUserSupportTickets(session.guildId, String(session.user.id))
    .find((item) => item.id === req.params.ticketId);
  if (!ticket) return res.status(404).json({ error: "ticket_not_found" });
  if (ticket.status !== "bekliyor") return res.status(409).json({ error: "ticket_not_waiting_for_team" });
  const updated = await requestSupportTeam(session.guildId, ticket.id);
  if (!updated) return res.status(500).json({ error: "ticket_escalation_save_failed" });
  return res.json({ ticket: updated });
});

router.post("/shop/support/:ticketId/team/messages", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  await loadShopState();
  const access = await supportTeamAccess(session);
  if (!access.allowed) return res.status(403).json({ error: "support_role_required" });
  const ticket = getSupportTicket(session.guildId, req.params.ticketId);
  if (!ticket) return res.status(404).json({ error: "ticket_not_found" });
  if (ticket.status === "kapali" || ticket.status === "ekip-bekliyor" || ticket.status === "bekliyor") {
    return res.status(409).json({ error: "ticket_must_be_claimed_first" });
  }
  if (ticket.status === "frarda-bekliyor" && !access.isOwner) {
    return res.status(403).json({ error: "ticket_escalated_to_owner" });
  }
  const body = String(req.body?.body || "").trim();
  if (!body) return res.status(400).json({ error: "message_empty" });
  const authorName = String(session.user.global_name ?? session.user.username ?? "Destek ekibi");
  const updated = await addSupportMessage(ticket.id, String(session.user.id), authorName, body);
  if (!updated) return res.status(503).json({ error: "support_message_save_failed" });
  return res.json({ ticket: updated });
});

router.post("/shop/support/:ticketId/team/:action", async (req, res) => {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  await loadShopState();
  const access = await supportTeamAccess(session);
  if (!access.allowed) return res.status(403).json({ error: "support_role_required" });
  const ticket = getSupportTicket(session.guildId, req.params.ticketId);
  if (!ticket) return res.status(404).json({ error: "ticket_not_found" });
  const action = String(req.params.action);
  const actorId = String(session.user.id);
  const actorName = String(session.user.global_name ?? session.user.username ?? "Destek ekibi");

  if (ticket.status === "kapali") return res.status(409).json({ error: "ticket_closed" });
  if (ticket.status === "frarda-bekliyor" && !access.isOwner) {
    return res.status(403).json({ error: "ticket_escalated_to_owner" });
  }

  let nextStatus: "acik" | "kilitli" | "frarda-bekliyor" | "kapali";
  if (action === "claim") {
    const canClaim = ticket.status === "ekip-bekliyor"
      || access.isOwner && ticket.status === "frarda-bekliyor"
      || ticket.status === "acik" && (ticket.assignedStaffId === actorId || access.isOwner);
    if (!canClaim) return res.status(409).json({ error: "ticket_not_available_to_claim" });
    nextStatus = "acik";
  } else if (action === "lock") {
    if (ticket.status !== "acik") return res.status(409).json({ error: "ticket_not_open_for_lock" });
    nextStatus = "kilitli";
  } else if (action === "unlock") {
    if (ticket.status !== "kilitli") return res.status(409).json({ error: "ticket_not_locked" });
    nextStatus = "acik";
  } else if (action === "close") {
    if (ticket.status === "bekliyor") return res.status(409).json({ error: "ticket_not_in_team_queue" });
    nextStatus = "kapali";
  } else if (action === "escalate") {
    if (!["ekip-bekliyor", "acik", "kilitli", "frarda-bekliyor"].includes(ticket.status)) {
      return res.status(409).json({ error: "ticket_not_in_team_queue" });
    }
    nextStatus = "frarda-bekliyor";
  } else {
    return res.status(404).json({ error: "support_action_not_found" });
  }

  const alreadyEscalated = action === "escalate" && ticket.status === "frarda-bekliyor";
  const updated = alreadyEscalated
    ? ticket
    : await updateSupportTicketStatus(session.guildId, ticket.id, nextStatus, actorId, actorName);
  if (!updated) return res.status(500).json({ error: "ticket_update_failed" });

  if (action === "escalate") {
    try {
      const notificationSent = await notifyFrArdaSupportEscalation(updated);
      return res.json({ ticket: updated, notificationSent });
    } catch (error) {
      console.warn("Destek talebi FrArda'ya aktarıldı ancak DM bildirimi gönderilemedi", error);
      return res.json({ ticket: updated, notificationSent: false });
    }
  }
  return res.json({ ticket: updated });
});

async function processShopPurchase(req: Request, res: Response, gift = false) {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized", loginUrl: `${apiBase(req)}/api/shop/auth/discord` });
  const productId = String(req.body?.productId || "");
  const giftRecipientId = gift ? String(req.body?.recipientId || "").trim() : "";
  if (gift && !/^\d{17,20}$/.test(giftRecipientId)) return res.status(400).json({ error: "invalid_recipient_id" });
  if (gift && giftRecipientId === String(session.user.id)) return res.status(400).json({ error: "gift_self_not_allowed" });
  let giftRecipient: any = null;
  if (gift) {
    try {
      giftRecipient = await discordApi(`/guilds/${session.guildId}/members/${giftRecipientId}`);
    } catch (error) {
      if (String(error).includes("Discord API 404")) {
        return res.status(404).json({ error: "recipient_not_in_server" });
      }
      console.warn("Hediye alıcısının sunucu üyeliği doğrulanamadı", error);
      return res.status(503).json({ error: "recipient_validation_unavailable" });
    }
    if (!giftRecipient?.user?.id || giftRecipient.user.bot) {
      return res.status(404).json({ error: "recipient_not_in_server" });
    }
  }
  await loadShopState();
  if (shopMaintenance(session.guildId).active) {
    return res.status(503).json({ error: "shop_maintenance", message: shopMaintenance(session.guildId).message });
  }
  let product = "";
  let price = 0;
  let roleId = "";
  let rolePurchaseKey = "";
  const specialDescription = String(req.body?.description || "").trim().slice(0, 2000);
  if (productId === "special-role" && specialDescription.length < 5) {
    return res.status(400).json({ error: "special_role_description_required" });
  }
  const orderTargetId = giftRecipientId || String(session.user.id);
  if (productId.startsWith("role:")) {
    const selectedRoleId = productId.slice(5);
    const roles = await shopRoles(session.guildId);
    const role = roles.find((r: any) => String(r.id) === selectedRoleId);
    if (!role) return res.status(404).json({ error: "product_not_found" });
    if (isVipShopRole(role)) return res.status(409).json({ error: "vip_requires_link" });
    rolePurchaseKey = `${session.guildId}:${orderTargetId}:${selectedRoleId}`;
    if (activeRolePurchases.has(rolePurchaseKey)) {
      return res.status(409).json({ error: "role_already_owned" });
    }
    const existingRoleOrder = getShopAdminSnapshot(session.guildId).orders
      .some((order: any) => String(order.roleId ?? "") === selectedRoleId && String(order.giftRecipientId || order.userId) === orderTargetId && order.status !== "iptal");
    if (existingRoleOrder) {
      return res.status(409).json({ error: "role_already_owned" });
    }
    activeRolePurchases.add(rolePurchaseKey);
    const saved = getShopProductOverride(session.guildId, productId);
    product = String(saved?.name ?? role.name);
    price = shopEffectivePrice(session.guildId, Number(saved?.price ?? shopPriceForRole(role, session.guildId)));
    roleId = String(role.id);
  } else {
    const base = productId === "special-role"
      ? { id: "special-role", name: "Özel Rol", price: 10_000 }
      : SHOP_BASE_PRODUCTS.find((item) => item.id === productId);
    const custom = getShopProductOverrides(session.guildId).find((item) => item.id === productId);
    const selected = { ...base, ...custom } as any;
    if (!selected.id || selected.active === false) return res.status(404).json({ error: "product_not_found" });
    product = String(selected.name);
    price = shopEffectivePrice(session.guildId, Number(selected.price));
    roleId = String(selected.roleId || "");
  }

  const availableStock = getShopProductOverride(session.guildId, productId)?.stock;
  if (availableStock != null && availableStock < 1) {
    if (rolePurchaseKey) activeRolePurchases.delete(rolePurchaseKey);
    return res.status(409).json({ error: "out_of_stock" });
  }
  try {
    const orderProduct = productId === "special-role" && specialDescription
      ? `${product} — Açıklama: ${specialDescription}`
      : product;
    const productOverride = getShopProductOverride(session.guildId, productId);
    const giftImageUrl = gift
      ? String(productOverride?.imageUrl || `${apiBase(req)}/shop-assets/fr-family-gift.png`).trim()
      : undefined;
    const giftRecipientName = gift
      ? String(giftRecipient.nick || giftRecipient.user.global_name || giftRecipient.user.username || "Discord üyesi")
      : undefined;
    const order = await createShopOrder(session.guildId, session.user, orderProduct, price, {
      roleId: roleId || undefined,
      giftRecipientId: giftRecipientId || undefined,
      giftRecipientName,
      giftImageUrl,
    });
    if (!order) return res.status(400).json({ error: "insufficient_balance", balance: getShopCoins(session.guildId, String(session.user.id)), price });
    let specialRoleSupportCreated = false;
    let specialRoleOwnerNotified = false;
    if (productId === "special-role" && specialDescription) {
      // Açık destek talebi varsa yeni talep açmak yerine aynı konuşmaya ekle.
      try {
        const ticket = await createSupportTicket(session.guildId, session.user, "Özel Rol Talebi");
        if (ticket) {
          const updated = await addSupportMessage(ticket.id, String(session.user.id), ticket.username, specialDescription);
          if (updated) {
            specialRoleSupportCreated = true;
            specialRoleOwnerNotified = await sendSupportMessageToOwner(updated, specialDescription);
          }
        }
      } catch (error) {
        console.warn("Özel rol destek bileti oluşturulamadı", error);
      }
    }
    if (!await decrementShopProductStock(session.guildId, productId)) {
      return res.status(409).json({ error: "out_of_stock" });
    }
    res.json({ balance: getShopCoins(session.guildId, String(session.user.id)), orderId: order.id, status: order.status, giftRecipientId: order.giftRecipientId, ...(productId === "special-role" ? { supportTicketCreated: specialRoleSupportCreated, supportOwnerNotified: specialRoleOwnerNotified } : {}) });
  } finally {
    if (rolePurchaseKey) activeRolePurchases.delete(rolePurchaseKey);
  }
}

router.get("/shop/economy-chat", async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private"); const session = sessionFrom(req); if (!session) return res.status(401).json({ error: "unauthorized" });
  const data = await readEconomyChat(); const messages = (data[session.guildId] || []).slice(-100); res.json({ messages, user: publicChatUser(session.user), serverLogo: "/assets/server-logo.gif" });
});
router.post("/shop/economy-chat", async (req, res) => {
  const session = sessionFrom(req); if (!session) return res.status(401).json({ error: "unauthorized" });
  const body = noMentions(String(req.body?.body ?? "").trim()).slice(0, 500); if (!body) return res.status(400).json({ error: "empty_message" });
  const key = `${session.guildId}:${session.user.id}`; const now = Date.now(); const last = chatSendTimes.get(key) || 0; if (now-last < 5000) return res.status(429).json({ error: "slowmode", remainingMs: 5000-(now-last) });
  const data = await readEconomyChat(); const messages = data[session.guildId] || []; const user = publicChatUser(session.user);
  const message: EconomyChatMessage = { id: crypto.randomUUID(), userId:user.id, username:user.username, avatar:user.avatar, body, createdAt:new Date(now).toISOString() };
  messages.push(message); data[session.guildId] = messages.slice(-500); await writeEconomyChat(data); chatSendTimes.set(key, now); res.json({ message });
});
router.patch("/shop/economy-chat/:messageId", async (req, res) => {
  const session = sessionFrom(req); if (!session) return res.status(401).json({ error: "unauthorized" });
  const body = noMentions(String(req.body?.body ?? "").trim()).slice(0, 500); if (!body) return res.status(400).json({ error: "empty_message" });
  const data = await readEconomyChat(); const messages = data[session.guildId] || []; const item = messages.find(m => m.id === req.params.messageId); if (!item) return res.status(404).json({ error:"message_not_found" });
  if (item.userId !== String(session.user.id)) return res.status(403).json({ error:"own_message_only" });
  item.body = body; item.editedAt = new Date().toISOString(); await writeEconomyChat(data); res.json({ message:item });
});
router.delete("/shop/economy-chat/:messageId", async (req, res) => {
  const session = sessionFrom(req); if (!session) return res.status(401).json({ error: "unauthorized" }); if (!await canManageShop(session)) return res.status(403).json({ error:"manager_only" });
  const data = await readEconomyChat(); const messages = data[session.guildId] || []; const next = messages.filter(m => m.id !== req.params.messageId); if (next.length === messages.length) return res.status(404).json({ error:"message_not_found" }); data[session.guildId] = next; await writeEconomyChat(data); res.json({ ok:true });
});
router.post("/shop/economy-command", async (req, res) => {
  const session = sessionFrom(req); if (!session) return res.status(401).json({ error: "unauthorized" });
  const command = String(req.body?.command ?? ""); const key = `${session.guildId}:${session.user.id}`; const now = Date.now();
  if (command === "slot") { const last = slotPlayTimes.get(key) || 0; if (now-last < 10000) return res.status(429).json({ error:"slot_timeout", remainingMs:10000-(now-last) }); slotPlayTimes.set(key,now); }
  try { const result = await runEconomyWebCommand(session.guildId,String(session.user.id),command,req.body?.args || {}); res.json({ result, balance:getShopCoins(session.guildId,String(session.user.id)) }); }
  catch (error) { res.status(400).json({ error: error instanceof Error ? error.message : "command_failed" }); }
});

router.post("/shop/purchase", (req, res) => processShopPurchase(req, res));
router.post("/shop/gift", (req, res) => processShopPurchase(req, res, true));

export default router;
