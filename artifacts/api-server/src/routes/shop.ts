import { Router, type Request, type Response } from "express";
import crypto from "node:crypto";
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
  mutateArcadeState,
  getArcadeState,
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
  res.json({
    products,
    balance,
    campaign: campaignActive ? { discount: getShopAdminSnapshot(session.guildId).activeCampaign?.discount ?? 0, expiresAt: getShopAdminSnapshot(session.guildId).activeCampaign?.expiresAt ?? null } : null,
    user: { ...discordShopUser(session.user), isOwner: await canManageShop(session) },
    guild: { id: session.guildId, name: "Discord Sunucusu" },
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

router.post("/shop/purchase", (req, res) => processShopPurchase(req, res));
router.post("/shop/gift", (req, res) => processShopPurchase(req, res, true));


// FR Family Arcade: persisted room state with authenticated REST polling.
const ARCADE_PRIVATE_ROOM_COST = 100;
const ARCADE_COSMETICS = [
  { id: "neon-theme", name: "Neon Oda Teması", price: 250, type: "theme" },
  { id: "space-theme", name: "Uzay Teması", price: 300, type: "theme" },
  { id: "gold-frame", name: "Altın Profil Çerçevesi", price: 400, type: "frame" },
  { id: "victory-effect", name: "Zafer Efekti", price: 500, type: "effect" },
];
const arcadeLines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function arcadeWinner(board: Array<string | null>) {
  for (const [a,b,c] of arcadeLines) if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  return board.every(Boolean) ? "draw" : null;
}
function arcadePublicRoom(room: any, userId: string) {
  return { ...room, players: (room.players || []).map((p: any) => ({ ...p, isSelf: p.id === userId })), chat: (room.chat || []).slice(-30) };
}
function arcadeRoomForUser(data: any, code: string, userId: string) {
  const room = data.rooms?.[code];
  if (!room || !room.players?.some((p: any) => p.id === userId)) return null;
  return room;
}
function arcadeError(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : "unknown";
  const known: Record<string, [number, string]> = {
    "ARCADE:room_not_found": [404, "room_not_found"], "ARCADE:room_full": [409, "room_full"],
    "ARCADE:already_in_room": [409, "already_in_room"], "ARCADE:private_room": [403, "private_room"],
    "ARCADE:not_owner": [403, "not_owner"], "ARCADE:not_ready": [409, "not_ready"],
    "ARCADE:need_players": [409, "need_players"], "ARCADE:not_your_turn": [409, "not_your_turn"],
    "ARCADE:invalid_move": [400, "invalid_move"], "ARCADE:game_not_started": [409, "game_not_started"],
    "ARCADE:game_finished": [409, "game_finished"], "ARCADE:not_in_room": [403, "not_in_room"],
    "ARCADE:item_owned": [409, "item_owned"], "ARCADE:item_not_owned": [403, "item_not_owned"],
  };
  const match = known[message];
  return res.status(match?.[0] ?? 500).json({ error: match?.[1] ?? "arcade_error" });
}
async function arcadeMutation(req: Request, res: Response, cost: number, reason: string, callback: (data: any, balance: number, session: NonNullable<ReturnType<typeof sessionFrom>>) => any) {
  const session = sessionFrom(req);
  if (!session) return res.status(401).json({ error: "unauthorized" });
  try {
    const result = await mutateArcadeState(session.guildId, String(session.user.id), cost, reason, (data, balance) => callback(data, balance, session));
    if ("error" in result) return res.status(result.error === "insufficient_coins" ? 400 : 503).json({ error: result.error, balance: getShopCoins(session.guildId, String(session.user.id)) });
    return res.json({ ...result.result, balance: result.balance });
  } catch (error) { return arcadeError(res, error); }
}
router.get("/shop/arcade/state", async (req, res) => {
  const session = sessionFrom(req); if (!session) return res.status(401).json({ error: "unauthorized" });
  await loadShopState();
  // The public endpoint exposes only active public rooms and the caller's own private room.
  const balance = getShopCoins(session.guildId, String(session.user.id));
  const data = await getArcadeState(session.guildId);
  const rooms = Object.values(data.rooms || {}).filter((room: any) => room.status !== "closed" && (room.visibility === "public" || room.players?.some((p: any) => p.id === String(session.user.id)))).map((room: any) => arcadePublicRoom(room, String(session.user.id)));
  const scores = Object.entries(data.scores || {}).map(([id, row]: [string, any]) => ({ id, name: row.name || "Oyuncu", wins: Number(row.wins || 0), losses: Number(row.losses || 0), draws: Number(row.draws || 0) })).sort((a, b) => b.wins - a.wins).slice(0, 10);
  const inventory = data.inventory?.[String(session.user.id)] || [];
  return res.json({ balance, rooms, scores, cosmetics: ARCADE_COSMETICS, inventory, snapshotAt: Date.now() });
});
router.post("/shop/arcade/rooms", (req, res) => {
  const visibility = String(req.body?.visibility || "public") === "private" ? "private" : "public";
  const cost = visibility === "private" ? ARCADE_PRIVATE_ROOM_COST : 0;
  return arcadeMutation(req, res, cost, "Arcade özel oda oluşturma", (data, _balance, session) => {
    const userId = String(session.user.id);
    if (Object.values(data.rooms || {}).some((r: any) => r.status !== "closed" && r.players?.some((p: any) => p.id === userId))) throw new Error("ARCADE:already_in_room");
    const code = crypto.randomBytes(4).toString("hex").toUpperCase();
    const room = { code, visibility, ownerId: userId, game: "xox", status: "waiting", createdAt: new Date().toISOString(), players: [{ id: userId, name: String(session.user.global_name || session.user.username || "Oyuncu"), mark: "X", ready: true, bot: false }], board: Array(9).fill(null), turn: "X", chat: [], round: 1 };
    data.rooms[code] = room;
    return { room: arcadePublicRoom(room, userId), privateRoomCost: cost };
  });
});
router.post("/shop/arcade/rooms/:code/join", (req, res) => arcadeMutation(req, res, 0, "Arcade odaya katılma", (data, _balance, session) => {
  const code = String(req.params.code || "").toUpperCase(); const room = data.rooms?.[code]; const userId = String(session.user.id);
  if (!room || room.status === "closed") throw new Error("ARCADE:room_not_found");
  if (room.visibility === "private" && String(req.body?.inviteCode || "").toUpperCase() !== code) throw new Error("ARCADE:private_room");
  if (room.players.some((p: any) => p.id === userId)) return { room: arcadePublicRoom(room, userId) };
  if (room.status !== "waiting" || room.players.length >= 2) throw new Error("ARCADE:room_full");
  room.players.push({ id: userId, name: String(session.user.global_name || session.user.username || "Oyuncu"), mark: "O", ready: false, bot: false });
  room.chat.push({ id: crypto.randomUUID(), system: true, body: `${room.players[1].name} odaya katıldı.`, createdAt: new Date().toISOString() });
  return { room: arcadePublicRoom(room, userId) };
}));
router.post("/shop/arcade/rooms/:code/ready", (req, res) => arcadeMutation(req, res, 0, "Arcade hazır durumu", (data, _balance, session) => {
  const room = arcadeRoomForUser(data, String(req.params.code).toUpperCase(), String(session.user.id)); if (!room) throw new Error("ARCADE:not_in_room");
  const player = room.players.find((p: any) => p.id === String(session.user.id)); player.ready = Boolean(req.body?.ready);
  return { room: arcadePublicRoom(room, String(session.user.id)) };
}));
router.post("/shop/arcade/rooms/:code/start", (req, res) => arcadeMutation(req, res, 0, "Arcade maçı başlatma", (data, _balance, session) => {
  const room = data.rooms?.[String(req.params.code).toUpperCase()]; if (!room) throw new Error("ARCADE:room_not_found");
  if (room.ownerId !== String(session.user.id)) throw new Error("ARCADE:not_owner");
  if (room.visibility === "private" && room.players.filter((p: any) => !p.bot).length < 2) throw new Error("ARCADE:need_players");
  if (room.visibility === "public" && room.players.filter((p: any) => !p.bot).length < 2) {
    if (room.players.length !== 1) throw new Error("ARCADE:need_players");
    if (!room.players.every((p: any) => p.ready)) throw new Error("ARCADE:not_ready");
    room.players.push({ id: `bot-${room.code}`, name: "FR Bot", mark: "O", ready: true, bot: true });
  }
  if (!room.players.every((p: any) => p.ready)) throw new Error("ARCADE:not_ready");
  room.status = "playing"; room.board = Array(9).fill(null); room.turn = "X"; room.startedAt = new Date().toISOString();
  return { room: arcadePublicRoom(room, String(session.user.id)) };
}));
router.post("/shop/arcade/rooms/:code/move", (req, res) => arcadeMutation(req, res, 0, "Arcade oyun hamlesi", (data, _balance, session) => {
  const room = arcadeRoomForUser(data, String(req.params.code).toUpperCase(), String(session.user.id)); if (!room) throw new Error("ARCADE:not_in_room");
  if (room.status !== "playing") throw new Error("ARCADE:game_not_started"); if (arcadeWinner(room.board)) throw new Error("ARCADE:game_finished");
  const player = room.players.find((p: any) => p.id === String(session.user.id)); if (player.mark !== room.turn) throw new Error("ARCADE:not_your_turn");
  const index = Number(req.body?.index); if (!Number.isInteger(index) || index < 0 || index > 8 || room.board[index]) throw new Error("ARCADE:invalid_move");
  room.board[index] = player.mark; room.turn = player.mark === "X" ? "O" : "X";
  let outcome = arcadeWinner(room.board);
  const botPlayer = room.players.find((p: any) => p.bot && p.mark === room.turn);
  if (!outcome && botPlayer) {
    const open = room.board.map((v: any, i: number) => v ? -1 : i).filter((i: number) => i >= 0);
    const wins = (mark: string) => open.find((i: number) => { const test = [...room.board]; test[i] = mark; return arcadeWinner(test) === mark; });
    const botMove = wins(botPlayer.mark) ?? wins(player.mark) ?? (room.board[4] === null ? 4 : open[0]);
    if (botMove !== undefined) room.board[botMove] = botPlayer.mark;
    room.turn = player.mark;
    outcome = arcadeWinner(room.board);
  }
  if (outcome && !room.resultRecorded) {
    room.resultRecorded = true; room.status = "finished"; room.result = outcome;
    for (const p of room.players.filter((x: any) => !x.bot)) { const score = data.scores[p.id] ||= { name: p.name, wins: 0, losses: 0, draws: 0 }; score.name = p.name; score[outcome === "draw" ? "draws" : outcome === p.mark ? "wins" : "losses"]++; }
  }
  return { room: arcadePublicRoom(room, String(session.user.id)) };
}));
router.post("/shop/arcade/rooms/:code/chat", (req, res) => arcadeMutation(req, res, 0, "Arcade sohbet mesajı", (data, _balance, session) => {
  const room = arcadeRoomForUser(data, String(req.params.code).toUpperCase(), String(session.user.id)); if (!room) throw new Error("ARCADE:not_in_room");
  const body = String(req.body?.body || "").trim().slice(0, 240); if (!body) throw new Error("ARCADE:invalid_move");
  room.chat.push({ id: crypto.randomUUID(), userId: String(session.user.id), name: room.players.find((p: any) => p.id === String(session.user.id))?.name || "Oyuncu", body, createdAt: new Date().toISOString() }); room.chat = room.chat.slice(-60);
  return { room: arcadePublicRoom(room, String(session.user.id)) };
}));
router.post("/shop/arcade/rooms/:code/leave", (req, res) => arcadeMutation(req, res, 0, "Arcade odadan ayrılma", (data, _balance, session) => {
  const code = String(req.params.code).toUpperCase(); const room = data.rooms?.[code]; if (!room) throw new Error("ARCADE:room_not_found");
  room.players = room.players.filter((p: any) => p.id !== String(session.user.id));
  if (!room.players.length) room.status = "closed"; else if (room.ownerId === String(session.user.id)) room.ownerId = room.players.find((p: any) => !p.bot)?.id || room.players[0].id;
  return { ok: true };
}));
router.post("/shop/arcade/store/:itemId/buy", (req, res) => {
  const item = ARCADE_COSMETICS.find((x) => x.id === req.params.itemId); if (!item) return res.status(404).json({ error: "item_not_found" });
  return arcadeMutation(req, res, item.price, `Arcade kozmetik satın alma: ${item.name}`, (data, _balance, session) => {
    const userId = String(session.user.id); data.inventory[userId] ||= []; if (data.inventory[userId].includes(item.id)) throw new Error("ARCADE:item_owned"); data.inventory[userId].push(item.id); return { item, inventory: data.inventory[userId] };
  });
});
router.post("/shop/arcade/store/:itemId/equip", (req, res) => arcadeMutation(req, res, 0, "Arcade kozmetik kuşanma", (data, _balance, session) => {
  const userId = String(session.user.id); if (!(data.inventory?.[userId] || []).includes(req.params.itemId)) throw new Error("ARCADE:item_not_owned"); data.equipped ||= {}; data.equipped[userId] ||= {}; data.equipped[userId][req.body?.type || "theme"] = req.params.itemId; return { equipped: data.equipped[userId] };
}));

export default router;
