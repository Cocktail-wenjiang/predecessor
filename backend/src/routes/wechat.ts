import crypto from "crypto";
import { Router } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { ensureDefaultUser } from "../lib/defaults";

interface WechatOauthConfig {
  appId: string;
  appSecret: string;
  redirectUri: string;
  callbackSuccessUrl: string;
}

interface WechatTokenResponse {
  access_token?: string;
  openid?: string;
  unionid?: string;
  errcode?: number;
  errmsg?: string;
}

interface WechatUserInfoResponse {
  openid?: string;
  nickname?: string;
  unionid?: string;
  headimgurl?: string;
  errcode?: number;
  errmsg?: string;
}

const oauthStates = new Map<string, { expiresAt: number }>();

function getWechatOauthConfig(): WechatOauthConfig {
  const frontendUrl = `http://127.0.0.1:${process.env.FRONTEND_PORT || 1314}/`;

  return {
    appId: (process.env.WECHAT_OPEN_APP_ID || "").trim(),
    appSecret: (process.env.WECHAT_OPEN_APP_SECRET || "").trim(),
    redirectUri: (process.env.WECHAT_OPEN_REDIRECT_URI || "").trim(),
    callbackSuccessUrl: (process.env.WECHAT_OPEN_CALLBACK_SUCCESS_URL || frontendUrl).trim()
  };
}

function isWechatOauthReady(config: WechatOauthConfig): boolean {
  return Boolean(config.appId && config.appSecret && config.redirectUri);
}

function cleanupOauthStates(): void {
  const now = Date.now();
  for (const [state, payload] of oauthStates.entries()) {
    if (payload.expiresAt <= now) {
      oauthStates.delete(state);
    }
  }
}

function createWechatAuthUrl(config: WechatOauthConfig): string {
  cleanupOauthStates();

  const state = crypto.randomBytes(16).toString("hex");
  oauthStates.set(state, {
    expiresAt: Date.now() + 10 * 60 * 1000
  });

  const url = new URL("https://open.weixin.qq.com/connect/qrconnect");
  url.searchParams.set("appid", config.appId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "snsapi_login");
  url.searchParams.set("state", state);

  return `${url.toString()}#wechat_redirect`;
}

function assertWechatSuccess(payload: { errcode?: number; errmsg?: string }, step: string): void {
  if (typeof payload.errcode === "number" && payload.errcode !== 0) {
    throw new Error(`${step} failed: ${payload.errmsg || payload.errcode}`);
  }
}

async function fetchWechatToken(code: string, config: WechatOauthConfig): Promise<WechatTokenResponse> {
  const url = new URL("https://api.weixin.qq.com/sns/oauth2/access_token");
  url.searchParams.set("appid", config.appId);
  url.searchParams.set("secret", config.appSecret);
  url.searchParams.set("code", code);
  url.searchParams.set("grant_type", "authorization_code");

  const response = await fetch(url, {
    headers: { Accept: "application/json" }
  });
  const payload = (await response.json()) as WechatTokenResponse;
  assertWechatSuccess(payload, "access_token");

  if (!payload.access_token || !payload.openid) {
    throw new Error("access_token response missing openid");
  }

  return payload;
}

async function fetchWechatUserInfo(token: WechatTokenResponse): Promise<WechatUserInfoResponse> {
  const url = new URL("https://api.weixin.qq.com/sns/userinfo");
  url.searchParams.set("access_token", String(token.access_token));
  url.searchParams.set("openid", String(token.openid));
  url.searchParams.set("lang", "zh_CN");

  const response = await fetch(url, {
    headers: { Accept: "application/json" }
  });
  const payload = (await response.json()) as WechatUserInfoResponse;
  assertWechatSuccess(payload, "userinfo");

  if (!payload.openid) {
    throw new Error("userinfo response missing openid");
  }

  return payload;
}

function buildCallbackUrl(baseUrl: string, params: Record<string, string>): string {
  const url = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

export const wechatRouter = Router();

wechatRouter.get("/status", async (_req, res) => {
  const config = getWechatOauthConfig();
  const user = await ensureDefaultUser();
  const connection = await prisma.wechatConnection.findUnique({
    where: { userId: user.id }
  });

  res.json({
    configured: isWechatOauthReady(config),
    requiresPublicCallback: true,
    connected: Boolean(connection),
    connection: connection
      ? {
          nickname: connection.nickname,
          openId: connection.openId,
          unionId: connection.unionId,
          avatarUrl: connection.avatarUrl,
          connectedAt: connection.connectedAt,
          lastLoginAt: connection.lastLoginAt
        }
      : null,
    importHint:
      "WeChat OAuth can verify who logged in, but personal chat history still needs to be exported from your own WeChat client and uploaded here.",
    limitations: [
      "WeChat Open Platform login returns account identity and profile data, not personal chat history.",
      "This project imports personal chat history from exported txt/json/html files after login.",
      "The callback URI must be registered in WeChat Open Platform. Production usually needs a public HTTPS domain."
    ]
  });
});

wechatRouter.get("/login", async (_req, res) => {
  const config = getWechatOauthConfig();
  if (!isWechatOauthReady(config)) {
    res.status(400).json({
      error: "WeChat OAuth is not configured. Set WECHAT_OPEN_APP_ID, WECHAT_OPEN_APP_SECRET, and WECHAT_OPEN_REDIRECT_URI first."
    });
    return;
  }

  res.json({
    authUrl: createWechatAuthUrl(config)
  });
});

wechatRouter.get("/callback", async (req, res) => {
  const config = getWechatOauthConfig();
  if (!isWechatOauthReady(config)) {
    res.redirect(buildCallbackUrl(config.callbackSuccessUrl, { wechat_error: "oauth_not_configured" }));
    return;
  }

  const code = String(req.query.code || "");
  const state = String(req.query.state || "");

  cleanupOauthStates();
  if (!code || !state || !oauthStates.has(state)) {
    res.redirect(buildCallbackUrl(config.callbackSuccessUrl, { wechat_error: "invalid_state_or_code" }));
    return;
  }

  oauthStates.delete(state);

  try {
    const token = await fetchWechatToken(code, config);
    const profile = await fetchWechatUserInfo(token);
    const user = await ensureDefaultUser();

    await prisma.wechatConnection.upsert({
      where: { userId: user.id },
      update: {
        openId: String(profile.openid),
        unionId: profile.unionid,
        nickname: profile.nickname,
        avatarUrl: profile.headimgurl,
        sourceAppId: config.appId,
        rawProfile: profile as unknown as Prisma.InputJsonValue,
        lastLoginAt: new Date()
      },
      create: {
        userId: user.id,
        openId: String(profile.openid),
        unionId: profile.unionid,
        nickname: profile.nickname,
        avatarUrl: profile.headimgurl,
        sourceAppId: config.appId,
        rawProfile: profile as unknown as Prisma.InputJsonValue
      }
    });

    res.redirect(buildCallbackUrl(config.callbackSuccessUrl, { wechat: "connected" }));
  } catch (error) {
    res.redirect(
      buildCallbackUrl(config.callbackSuccessUrl, {
        wechat_error: (error as Error).message
      })
    );
  }
});

wechatRouter.post("/disconnect", async (_req, res) => {
  const user = await ensureDefaultUser();
  await prisma.wechatConnection.deleteMany({
    where: { userId: user.id }
  });

  res.json({ ok: true });
});
