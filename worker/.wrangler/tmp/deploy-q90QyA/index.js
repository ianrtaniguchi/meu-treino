var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/ifes.ts
var IFES_VITORIA_NEWS_URL = "https://vitoria.ifes.edu.br/noticias";
var IFES_VITORIA_RSS_URL = "https://vitoria.ifes.edu.br/noticias?format=feed&type=rss";
var IFES_VITORIA_ORIGIN = "https://vitoria.ifes.edu.br";
var PWA_APP_BASE_URL = "https://ianrtaniguchi.github.io/meu-treino/";
var PWA_APP_NOTICIAS_URL = "https://ianrtaniguchi.github.io/meu-treino/?tab=noticias";
var PWA_APP_ICON_URL = "https://ianrtaniguchi.github.io/meu-treino/icon-192.png";
var MAX_PUSHES_PER_RUN = 5;
var MAX_PUSH_BODY_CHARS = 120;
var HTML_ENTITIES = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&quot;": '"',
  "&#039;": "'",
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&ndash;": "\u2013",
  "&mdash;": "\u2014",
  "&aacute;": "\xE1",
  "&Aacute;": "\xC1",
  "&agrave;": "\xE0",
  "&Agrave;": "\xC0",
  "&atilde;": "\xE3",
  "&Atilde;": "\xC3",
  "&acirc;": "\xE2",
  "&Acirc;": "\xC2",
  "&eacute;": "\xE9",
  "&Eacute;": "\xC9",
  "&ecirc;": "\xEA",
  "&Ecirc;": "\xCA",
  "&iacute;": "\xED",
  "&Iacute;": "\xCD",
  "&oacute;": "\xF3",
  "&Oacute;": "\xD3",
  "&otilde;": "\xF5",
  "&Otilde;": "\xD5",
  "&ocirc;": "\xF4",
  "&Ocirc;": "\xD4",
  "&uacute;": "\xFA",
  "&Uacute;": "\xDA",
  "&ccedil;": "\xE7",
  "&Ccedil;": "\xC7",
  "&ordf;": "\xAA",
  "&ordm;": "\xBA"
};
function decodeHtmlEntities(input) {
  if (!input) return "";
  let s = input.replace(/&[a-zA-Z0-9#]+;/g, (entity) => {
    if (HTML_ENTITIES[entity]) return HTML_ENTITIES[entity];
    const dec = entity.match(/^&#(\d+);$/);
    if (dec) return String.fromCharCode(Number.parseInt(dec[1], 10));
    const hex = entity.match(/^&#x([0-9a-fA-F]+);$/);
    if (hex) return String.fromCharCode(Number.parseInt(hex[1], 16));
    return entity;
  });
  return s;
}
__name(decodeHtmlEntities, "decodeHtmlEntities");
function stripHtmlTags(input) {
  return decodeHtmlEntities(input.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}
__name(stripHtmlTags, "stripHtmlTags");
function truncateSummary(text, maxChars = MAX_PUSH_BODY_CHARS) {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}\u2026`;
}
__name(truncateSummary, "truncateSummary");
function isCampusVitoriaNewsUrl(rawUrl) {
  try {
    const u = new URL(rawUrl, IFES_VITORIA_ORIGIN);
    if (u.hostname !== "vitoria.ifes.edu.br") return false;
    return /^\/noticias\/\d+-[a-z0-9-]+/i.test(u.pathname);
  } catch {
    return false;
  }
}
__name(isCampusVitoriaNewsUrl, "isCampusVitoriaNewsUrl");
function canonicalizeVitoriaUrl(rawUrl) {
  const u = new URL(rawUrl, IFES_VITORIA_ORIGIN);
  u.protocol = "https:";
  u.search = "";
  u.hash = "";
  return u.toString();
}
__name(canonicalizeVitoriaUrl, "canonicalizeVitoriaUrl");
async function computeNewsId(canonicalUrl) {
  const data = new TextEncoder().encode(canonicalUrl.trim());
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < 10; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return `vix-${hex}`;
}
__name(computeNewsId, "computeNewsId");
function parseIfesDateTimeToIso(dateStr, timeStr) {
  const dm = dateStr.trim().match(/^(\d{2})\/(\d{2})\/(\d{2}|\d{4})$/);
  if (!dm) {
    throw new Error(`Data inv\xE1lida no Ifes: "${dateStr}"`);
  }
  const day = dm[1];
  const month = dm[2];
  const yearRaw = dm[3];
  const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
  let hh = "00";
  let mm = "00";
  if (timeStr && timeStr.trim()) {
    const tm = timeStr.trim().match(/(\d{1,2})\s*[h:]\s*(\d{2})/i);
    if (tm) {
      hh = tm[1].padStart(2, "0");
      mm = tm[2].padStart(2, "0");
    }
  }
  return `${year}-${month}-${day}T${hh}:${mm}:00-03:00`;
}
__name(parseIfesDateTimeToIso, "parseIfesDateTimeToIso");
async function parseIfesVitoriaHtml(html) {
  if (!html || typeof html !== "string") return [];
  const items = [];
  const seenUrls = /* @__PURE__ */ new Set();
  const tileBlocks = html.split(/<div\s+class=["'][^"']*\btileItem\b[^"']*["'][^>]*>/i).slice(1);
  for (const rawBlock of tileBlocks) {
    const block = rawBlock.split(/<!--\s*div\.tileItem\s*-->/i)[0] ?? rawBlock;
    const linkMatch = block.match(
      /<h2\s+class=["'][^"']*\btileHeadline\b[^"']*["'][^>]*>[\s\S]*?<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i
    );
    if (!linkMatch) continue;
    const rawHref = decodeHtmlEntities(linkMatch[1].trim());
    const title = stripHtmlTags(linkMatch[2]);
    if (!title || !isCampusVitoriaNewsUrl(rawHref)) continue;
    const url = canonicalizeVitoriaUrl(rawHref);
    if (seenUrls.has(url)) continue;
    const descMatch = block.match(
      /<span\s+class=["'][^"']*\bdescription\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const summary = descMatch ? stripHtmlTags(descMatch[1]) : "";
    const dateMatch = block.match(/icon-calendar[^>]*><\/i>\s*(\d{2}\/\d{2}\/\d{2,4})/i) ?? block.match(/\b(\d{2}\/\d{2}\/\d{2,4})\b/);
    const timeMatch = block.match(/icon-time[^>]*><\/i>\s*(\d{1,2}h\d{2})/i) ?? block.match(/\b(\d{1,2}h\d{2})\b/i);
    if (!dateMatch) continue;
    const publishedAt = parseIfesDateTimeToIso(dateMatch[1], timeMatch?.[1]);
    const id = await computeNewsId(url);
    seenUrls.add(url);
    items.push({
      id,
      title,
      summary,
      publishedAt,
      url
    });
  }
  return items;
}
__name(parseIfesVitoriaHtml, "parseIfesVitoriaHtml");
async function parseIfesVitoriaRss(xml) {
  if (!xml || typeof xml !== "string") return [];
  const items = [];
  const seenUrls = /* @__PURE__ */ new Set();
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];
  for (const itemXml of itemMatches) {
    const titleMatch = itemXml.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = itemXml.match(/<link>([\s\S]*?)<\/link>/i);
    const descMatch = itemXml.match(/<description>([\s\S]*?)<\/description>/i);
    const pubDateMatch = itemXml.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
    if (!titleMatch || !linkMatch) continue;
    const rawLink = stripHtmlTags(linkMatch[1]);
    if (!isCampusVitoriaNewsUrl(rawLink)) continue;
    const url = canonicalizeVitoriaUrl(rawLink);
    if (seenUrls.has(url)) continue;
    const title = stripHtmlTags(titleMatch[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"));
    const rawDesc = (descMatch?.[1] ?? "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
    const summary = stripHtmlTags(rawDesc);
    let publishedAt = (/* @__PURE__ */ new Date()).toISOString();
    if (pubDateMatch) {
      const d = new Date(pubDateMatch[1].trim());
      if (!Number.isNaN(d.getTime())) {
        const pad = /* @__PURE__ */ __name((n) => String(n).padStart(2, "0"), "pad");
        publishedAt = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00-03:00`;
      }
    }
    const id = await computeNewsId(url);
    seenUrls.add(url);
    items.push({ id, title, summary, publishedAt, url });
  }
  return items;
}
__name(parseIfesVitoriaRss, "parseIfesVitoriaRss");
function selectNewNewsItems(extracted, existingIds) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of extracted) {
    if (!existingIds.has(item.id) && !seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}
__name(selectNewNewsItems, "selectNewNewsItems");
function normalizeForMatch(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
__name(normalizeForMatch, "normalizeForMatch");
function matchesKeywords(item, keywords) {
  if (!keywords || keywords.length === 0) return true;
  const validKeywords = keywords.map(normalizeForMatch).filter(Boolean);
  if (validKeywords.length === 0) return true;
  const haystack = normalizeForMatch(`${item.title} ${item.summary}`);
  return validKeywords.some((kw) => haystack.includes(kw));
}
__name(matchesKeywords, "matchesKeywords");
function buildPushNotificationsForItems(newItems, keywords = [], isFirstSeed = false) {
  if (isFirstSeed || newItems.length === 0) return [];
  const matched = newItems.filter((it) => matchesKeywords(it, keywords));
  if (matched.length === 0) return [];
  if (matched.length > MAX_PUSHES_PER_RUN) {
    const newest = matched[0];
    const previewTitles = matched.slice(0, 3).map((i) => i.title).join(" \xB7 ");
    return [
      {
        title: `${matched.length} novas not\xEDcias do Ifes`,
        body: truncateSummary(previewTitles || newest.title, MAX_PUSH_BODY_CHARS),
        url: newest.url,
        route: "noticias",
        newsId: newest.id,
        groupedCount: matched.length
      }
    ];
  }
  return matched.map((it) => ({
    title: it.title,
    body: truncateSummary(it.summary || it.title, MAX_PUSH_BODY_CHARS),
    url: it.url,
    route: "noticias",
    newsId: it.id
  }));
}
__name(buildPushNotificationsForItems, "buildPushNotificationsForItems");
function buildFcmHttpV1Message(fcmToken, notif) {
  const title = String(notif.title || "Not\xEDcias do Ifes \u2013 Campus Vit\xF3ria").trim();
  const body = truncateSummary(String(notif.body || title), MAX_PUSH_BODY_CHARS);
  const httpsLink = /^https:\/\//i.test(String(notif.url || "").trim()) ? String(notif.url).trim() : PWA_APP_NOTICIAS_URL;
  const route = String(notif.route || "noticias");
  const newsId = String(notif.newsId || "ifes-noticias");
  return {
    message: {
      token: fcmToken,
      notification: {
        title,
        body
      },
      data: {
        url: httpsLink,
        route,
        newsId
      },
      webpush: {
        headers: {
          TTL: "86400",
          Urgency: "high"
        },
        notification: {
          title,
          body,
          icon: PWA_APP_ICON_URL,
          badge: PWA_APP_ICON_URL,
          data: {
            url: httpsLink,
            route,
            newsId
          }
        },
        fcm_options: {
          link: httpsLink
        }
      }
    }
  };
}
__name(buildFcmHttpV1Message, "buildFcmHttpV1Message");
function isFcmTokenInvalidResponse(status, responseBody) {
  const raw = typeof responseBody === "string" ? responseBody : JSON.stringify(responseBody ?? {});
  if (status === 404 && raw.includes("UNREGISTERED")) {
    return true;
  }
  if (status === 400 && (raw.includes("INVALID_ARGUMENT") || raw.toLowerCase().includes("not a valid fcm registration token"))) {
    return true;
  }
  return false;
}
__name(isFcmTokenInvalidResponse, "isFcmTokenInvalidResponse");
function bytesToBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 = typeof btoa === "function" ? btoa(bin) : Buffer.from(bytes).toString("base64");
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
__name(bytesToBase64Url, "bytesToBase64Url");
function strToBase64Url(str) {
  return bytesToBase64Url(new TextEncoder().encode(str));
}
__name(strToBase64Url, "strToBase64Url");
function pemToArrayBuffer(pem) {
  const b64 = pem.replace(/-----BEGIN [A-Z ]+-----/g, "").replace(/-----END [A-Z ]+-----/g, "").replace(/\\n/g, "").replace(/\s+/g, "");
  const bin = typeof atob === "function" ? atob(b64) : Buffer.from(b64, "base64").toString("binary");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}
__name(pemToArrayBuffer, "pemToArrayBuffer");
async function importServiceAccountPrivateKey(pem) {
  const pkcs8 = pemToArrayBuffer(pem);
  return crypto.subtle.importKey(
    "pkcs8",
    pkcs8,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
}
__name(importServiceAccountPrivateKey, "importServiceAccountPrivateKey");
async function signServiceAccountJwt(sa, scopes = [
  "https://www.googleapis.com/auth/firebase.messaging",
  "https://www.googleapis.com/auth/datastore"
], nowMs = Date.now()) {
  const nowSec = Math.floor(nowMs / 1e3);
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iss: sa.client_email,
    sub: sa.client_email,
    aud: tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
    scope: scopes.join(" ")
  };
  const unsigned = `${strToBase64Url(JSON.stringify(header))}.${strToBase64Url(JSON.stringify(payload))}`;
  const key = await importServiceAccountPrivateKey(sa.private_key);
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned)
  );
  return `${unsigned}.${bytesToBase64Url(new Uint8Array(sig))}`;
}
__name(signServiceAccountJwt, "signServiceAccountJwt");
var serviceAccountTokenCache = null;
function resetIfesCachesForTest() {
  serviceAccountTokenCache = null;
}
__name(resetIfesCachesForTest, "resetIfesCachesForTest");
function parseServiceAccountSecret(rawSecret, expectedProjectId) {
  if (!rawSecret || !rawSecret.trim()) {
    throw new Error("Secret FCM_SERVICE_ACCOUNT n\xE3o configurado no Worker.");
  }
  let parsed;
  try {
    parsed = JSON.parse(rawSecret);
  } catch {
    throw new Error("Secret FCM_SERVICE_ACCOUNT n\xE3o \xE9 um JSON v\xE1lido.");
  }
  if (!parsed?.project_id || !parsed?.client_email || !parsed?.private_key) {
    throw new Error("FCM_SERVICE_ACCOUNT incompleto (exige project_id, client_email e private_key).");
  }
  const targetProject = (expectedProjectId ?? "meu-treino-2007").trim();
  if (targetProject && String(parsed.project_id).trim() !== targetProject) {
    throw new Error(
      `FCM_SERVICE_ACCOUNT pertence ao projeto "${parsed.project_id}", mas o projeto esperado \xE9 "${targetProject}". Gere a Service Account no projeto Firebase "${targetProject}".`
    );
  }
  return parsed;
}
__name(parseServiceAccountSecret, "parseServiceAccountSecret");
async function getServiceAccountAccessToken(sa, fetcher = fetch, nowMs = Date.now()) {
  if (serviceAccountTokenCache && nowMs < serviceAccountTokenCache.expiresAt) {
    return serviceAccountTokenCache.token;
  }
  const assertion = await signServiceAccountJwt(
    sa,
    [
      "https://www.googleapis.com/auth/firebase.messaging",
      "https://www.googleapis.com/auth/datastore"
    ],
    nowMs
  );
  const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion
  });
  const res = await fetcher(tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  });
  if (!res.ok) {
    throw new Error(`Falha ao obter token OAuth2 da service account (HTTP ${res.status}).`);
  }
  const data = await res.json();
  if (!data?.access_token) {
    throw new Error("Resposta OAuth2 da service account sem access_token.");
  }
  const ttlSec = Math.max(60, (Number(data.expires_in) || 3600) - 60);
  serviceAccountTokenCache = {
    token: data.access_token,
    expiresAt: nowMs + ttlSec * 1e3
  };
  return data.access_token;
}
__name(getServiceAccountAccessToken, "getServiceAccountAccessToken");
function firestoreBaseUrl(projectId) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}
__name(firestoreBaseUrl, "firestoreBaseUrl");
function encodeFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === void 0) {
      fields[k] = { nullValue: null };
    } else if (typeof v === "string") {
      fields[k] = { stringValue: v };
    } else if (typeof v === "boolean") {
      fields[k] = { booleanValue: v };
    } else if (typeof v === "number") {
      fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    } else if (Array.isArray(v)) {
      fields[k] = {
        arrayValue: {
          values: v.map((item) => ({ stringValue: String(item) }))
        }
      };
    }
  }
  return { fields };
}
__name(encodeFirestoreFields, "encodeFirestoreFields");
function decodeFirestoreDoc(doc) {
  const out = {};
  const fields = doc?.fields ?? {};
  for (const [k, raw] of Object.entries(fields)) {
    if (!raw || typeof raw !== "object") continue;
    if ("stringValue" in raw) out[k] = raw.stringValue;
    else if ("booleanValue" in raw) out[k] = Boolean(raw.booleanValue);
    else if ("integerValue" in raw) out[k] = Number(raw.integerValue);
    else if ("doubleValue" in raw) out[k] = Number(raw.doubleValue);
    else if ("nullValue" in raw) out[k] = null;
    else if ("arrayValue" in raw) {
      const vals = raw.arrayValue?.values;
      out[k] = Array.isArray(vals) ? vals.map((x) => x?.stringValue ?? "").filter(Boolean) : [];
    }
  }
  return out;
}
__name(decodeFirestoreDoc, "decodeFirestoreDoc");
async function readIfesMeta(projectId, accessToken, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/meta/ifesNoticias`;
  const res = await fetcher(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (res.status === 404 || !res.ok) {
    return {
      lastRunAt: null,
      lastNewestId: null,
      totalCount: 0,
      consecutiveZeroRuns: 0,
      lastError: null,
      alert: null
    };
  }
  const d = decodeFirestoreDoc(await res.json());
  return {
    lastRunAt: typeof d.lastRunAt === "string" ? d.lastRunAt : null,
    lastNewestId: typeof d.lastNewestId === "string" ? d.lastNewestId : null,
    totalCount: typeof d.totalCount === "number" ? d.totalCount : 0,
    consecutiveZeroRuns: typeof d.consecutiveZeroRuns === "number" ? d.consecutiveZeroRuns : 0,
    lastError: typeof d.lastError === "string" ? d.lastError : null,
    alert: typeof d.alert === "string" ? d.alert : null
  };
}
__name(readIfesMeta, "readIfesMeta");
async function writeIfesMeta(projectId, accessToken, meta, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/meta/ifesNoticias`;
  await fetcher(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(encodeFirestoreFields(meta))
  });
}
__name(writeIfesMeta, "writeIfesMeta");
async function listExistingNewsIds(projectId, accessToken, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/ifesNoticias?pageSize=200&mask.fieldPaths=url`;
  const res = await fetcher(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const ids = /* @__PURE__ */ new Set();
  if (!res.ok) return ids;
  const data = await res.json();
  for (const doc of data.documents ?? []) {
    const parts = (doc.name ?? "").split("/");
    const id = parts[parts.length - 1];
    if (id) ids.add(id);
  }
  return ids;
}
__name(listExistingNewsIds, "listExistingNewsIds");
async function saveNewsItemToFirestore(projectId, accessToken, item, nowMs, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/ifesNoticias/${encodeURIComponent(item.id)}`;
  await fetcher(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(
      encodeFirestoreFields({
        id: item.id,
        title: item.title,
        summary: item.summary,
        publishedAt: item.publishedAt,
        url: item.url,
        createdAt: nowMs
      })
    )
  });
}
__name(saveNewsItemToFirestore, "saveNewsItemToFirestore");
async function listFcmTokens(projectId, accessToken, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/fcmTokens?pageSize=100`;
  const res = await fetcher(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) return [];
  const data = await res.json();
  const out = [];
  for (const raw of data.documents ?? []) {
    const parts = String(raw.name ?? "").split("/");
    const docId = parts[parts.length - 1];
    const d = decodeFirestoreDoc(raw);
    if (typeof d.token === "string" && d.token) {
      out.push({
        docId,
        token: d.token,
        uid: String(d.uid ?? ""),
        createdAt: Number(d.createdAt ?? 0),
        userAgent: String(d.userAgent ?? ""),
        enabled: d.enabled !== false,
        keywords: Array.isArray(d.keywords) ? d.keywords : []
      });
    }
  }
  return out;
}
__name(listFcmTokens, "listFcmTokens");
async function deleteFcmTokenDoc(projectId, accessToken, docId, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/fcmTokens/${encodeURIComponent(docId)}`;
  await fetcher(url, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${accessToken}` }
  });
}
__name(deleteFcmTokenDoc, "deleteFcmTokenDoc");
async function sendFcmNotificationToToken(projectId, accessToken, tokenDoc, notif, fetcher) {
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  const payload = buildFcmHttpV1Message(tokenDoc.token, notif);
  const preview = `${tokenDoc.token.slice(0, 12)}\u2026`;
  try {
    const res = await fetcher(fcmUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      return { docId: tokenDoc.docId, tokenPreview: preview, ok: true, status: res.status };
    }
    const errText = await res.text();
    console.error(
      `[fcm-error] status=${res.status} docId=${tokenDoc.docId} token=${preview} body=${errText}`
    );
    const invalid = isFcmTokenInvalidResponse(res.status, errText);
    if (invalid && tokenDoc.docId) {
      console.warn(
        `[fcm-token-delete] Removendo token inv\xE1lido docId=${tokenDoc.docId} (${preview}). Body completo: ${errText}`
      );
      await deleteFcmTokenDoc(projectId, accessToken, tokenDoc.docId, fetcher);
    }
    let detailedReason = `HTTP ${res.status}: ${errText.slice(0, 240)}`;
    try {
      const parsedErr = JSON.parse(errText);
      const msg = parsedErr?.error?.message ?? "";
      const statusStr = parsedErr?.error?.status ?? "";
      const fcmCode = parsedErr?.error?.details?.find((d) => d?.errorCode)?.errorCode ?? "";
      if (res.status === 401 || fcmCode === "THIRD_PARTY_AUTH_ERROR" || msg.includes("Third party auth error")) {
        detailedReason = `HTTP ${res.status}: ${msg || "Third party auth error."} (${statusStr || "UNAUTHENTICATED"}) \u2014 Token Web Push vinculado a outra chave VAPID ou certificado VAPID divergente no Firebase Console. Toque em "$ ativar notifica\xE7\xF5es" para recriar a inscri\xE7\xE3o.`;
      } else if (msg) {
        detailedReason = `HTTP ${res.status}: ${msg}${statusStr ? ` (${statusStr})` : ""}`;
      }
    } catch {
    }
    return {
      docId: tokenDoc.docId,
      tokenPreview: preview,
      ok: false,
      status: res.status,
      reason: invalid ? `Token inv\xE1lido/expirado removido (${detailedReason})` : detailedReason,
      removedInvalidToken: invalid
    };
  } catch (e) {
    return {
      docId: tokenDoc.docId,
      tokenPreview: preview,
      ok: false,
      status: 0,
      reason: e?.message || "Falha de rede ao chamar FCM"
    };
  }
}
__name(sendFcmNotificationToToken, "sendFcmNotificationToToken");
async function runIfesCron(env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const projectId = (env.FIREBASE_PROJECT_ID ?? "meu-treino-2007").trim() || "meu-treino-2007";
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId);
  const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs);
  const prevMeta = await readIfesMeta(projectId, accessToken, fetcher);
  const existingIds = await listExistingNewsIds(projectId, accessToken, fetcher);
  const hadItemsBefore = existingIds.size > 0 || prevMeta.totalCount > 0;
  let extracted = [];
  let fetchError = null;
  try {
    const htmlRes = await fetcher(IFES_VITORIA_NEWS_URL, {
      headers: { "User-Agent": "MeuTreino-IfesBot/1.0 (+https://ianrtaniguchi.github.io)" }
    });
    if (htmlRes.ok) {
      const html = await htmlRes.text();
      extracted = await parseIfesVitoriaHtml(html);
    } else {
      fetchError = `HTTP ${htmlRes.status} ao buscar HTML do Ifes`;
    }
  } catch (e) {
    fetchError = `Erro ao buscar HTML do Ifes: ${e.message}`;
  }
  if (extracted.length === 0) {
    try {
      const rssRes = await fetcher(IFES_VITORIA_RSS_URL, {
        headers: { "User-Agent": "MeuTreino-IfesBot/1.0 (+https://ianrtaniguchi.github.io)" }
      });
      if (rssRes.ok) {
        const xml = await rssRes.text();
        extracted = await parseIfesVitoriaRss(xml);
        if (extracted.length > 0) fetchError = null;
      }
    } catch (e) {
      if (!fetchError) fetchError = `Erro ao buscar RSS do Ifes: ${e.message}`;
    }
  }
  if (extracted.length === 0) {
    const nextZeroRuns = prevMeta.consecutiveZeroRuns + 1;
    const errMsg = fetchError || (hadItemsBefore ? "Parser retornou 0 itens da p\xE1gina do Ifes." : "Nenhum item extra\xEDdo.");
    const alertMsg = nextZeroRuns >= 3 ? `Alerta: coletor do Ifes retornou 0 itens por ${nextZeroRuns} execu\xE7\xF5es seguidas. Verifique se o HTML de vitoria.ifes.edu.br/noticias mudou.` : prevMeta.alert;
    const nextMeta2 = {
      ...prevMeta,
      lastRunAt: nowIso,
      consecutiveZeroRuns: nextZeroRuns,
      lastError: errMsg,
      alert: alertMsg
    };
    await writeIfesMeta(projectId, accessToken, nextMeta2, fetcher);
    return {
      ok: false,
      isFirstSeed: false,
      extractedCount: 0,
      newItemsCount: 0,
      pushesSent: 0,
      invalidTokensRemoved: 0,
      meta: nextMeta2
    };
  }
  const isFirstSeed = existingIds.size === 0 && prevMeta.lastRunAt === null;
  const newItems = selectNewNewsItems(extracted, existingIds);
  for (const item of newItems) {
    await saveNewsItemToFirestore(projectId, accessToken, item, nowMs, fetcher);
  }
  let pushesSent = 0;
  let invalidTokensRemoved = 0;
  if (!isFirstSeed && newItems.length > 0) {
    const tokens = (await listFcmTokens(projectId, accessToken, fetcher)).filter((t) => t.enabled);
    for (const tokenDoc of tokens) {
      const payloads = buildPushNotificationsForItems(newItems, tokenDoc.keywords, false);
      for (const notif of payloads) {
        const sendRes = await sendFcmNotificationToToken(projectId, accessToken, tokenDoc, notif, fetcher);
        if (sendRes.ok) pushesSent++;
        if (sendRes.removedInvalidToken) {
          invalidTokensRemoved++;
          break;
        }
      }
    }
  }
  const nextMeta = {
    lastRunAt: nowIso,
    lastNewestId: extracted[0]?.id ?? prevMeta.lastNewestId,
    totalCount: existingIds.size + newItems.length,
    consecutiveZeroRuns: 0,
    lastError: null,
    alert: null
  };
  await writeIfesMeta(projectId, accessToken, nextMeta, fetcher);
  return {
    ok: true,
    isFirstSeed,
    extractedCount: extracted.length,
    newItemsCount: newItems.length,
    pushesSent,
    invalidTokensRemoved,
    meta: nextMeta
  };
}
__name(runIfesCron, "runIfesCron");
async function getIfesStatusReport(env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const projectId = (env.FIREBASE_PROJECT_ID ?? "meu-treino-2007").trim() || "meu-treino-2007";
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId);
  const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs);
  const meta = await readIfesMeta(projectId, accessToken, fetcher);
  const existingIds = await listExistingNewsIds(projectId, accessToken, fetcher);
  return {
    lastRunAt: meta.lastRunAt,
    lastNewestId: meta.lastNewestId,
    totalNoticias: Math.max(meta.totalCount, existingIds.size),
    consecutiveZeroRuns: meta.consecutiveZeroRuns,
    lastError: meta.lastError,
    alert: meta.alert
  };
}
__name(getIfesStatusReport, "getIfesStatusReport");
async function sendTestPushToUserTokens(uid, env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const projectId = (env.FIREBASE_PROJECT_ID ?? "meu-treino-2007").trim() || "meu-treino-2007";
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId);
  const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs);
  const allTokens = await listFcmTokens(projectId, accessToken, fetcher);
  const userTokens = allTokens.filter((t) => t.uid === uid);
  const testPayload = {
    title: "Teste de notifica\xE7\xE3o do app",
    body: "Notifica\xE7\xF5es das not\xEDcias do Ifes Campus Vit\xF3ria est\xE3o ativas neste aparelho.",
    url: PWA_APP_NOTICIAS_URL,
    route: "noticias",
    newsId: "test-push"
  };
  const results = [];
  let sent = 0;
  let failed = 0;
  for (const tokenDoc of userTokens) {
    const r = await sendFcmNotificationToToken(projectId, accessToken, tokenDoc, testPayload, fetcher);
    if (r.ok) sent++;
    else failed++;
    results.push(r);
  }
  return {
    status: "ok",
    uid,
    totalTokens: userTokens.length,
    sent,
    failed,
    results
  };
}
__name(sendTestPushToUserTokens, "sendTestPushToUserTokens");
var VALID_RECURRENCES = /* @__PURE__ */ new Set(["none", "daily", "weekly", "monthly"]);
function normalizeReminderRecurrence(raw, monthlyDayOfMonth) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "none";
  if (!VALID_RECURRENCES.has(s)) return "none";
  if (s === "monthly" && (!Number.isInteger(monthlyDayOfMonth) || Number(monthlyDayOfMonth) < 1 || Number(monthlyDayOfMonth) > 31)) return "none";
  return s;
}
__name(normalizeReminderRecurrence, "normalizeReminderRecurrence");
function normalizeReminderTriggerAtUtc(rawDateTime) {
  const s = String(rawDateTime ?? "").trim();
  if (!s) {
    throw new Error("Data/hora do lembrete ausente.");
  }
  let normalized = s.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/, "$1T$2");
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    normalized = `${normalized}T09:00:00-03:00`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) {
    normalized = `${normalized}:00-03:00`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(normalized)) {
    normalized = `${normalized}-03:00`;
  }
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`Data/hora inv\xE1lida para o lembrete: "${rawDateTime}"`);
  }
  return d.toISOString();
}
__name(normalizeReminderTriggerAtUtc, "normalizeReminderTriggerAtUtc");
function computeNextReminderTriggerAtUtc(currentTriggerAtIso, recurrence, nowMs = Date.now(), monthlyDayOfMonth) {
  const baseMs = Date.parse(currentTriggerAtIso);
  if (Number.isNaN(baseMs)) {
    throw new Error(`triggerAt inv\xE1lido: "${currentTriggerAtIso}"`);
  }
  if (recurrence === "monthly") {
    if (!Number.isInteger(monthlyDayOfMonth) || monthlyDayOfMonth < 1 || monthlyDayOfMonth > 31) {
      throw new Error("monthlyDayOfMonth deve ser um dia entre 1 e 31 para lembretes mensais.");
    }
    const localBase = new Date(baseMs - 3 * 60 * 60 * 1e3);
    const currentDueDate = new Date(Date.UTC(
      localBase.getUTCFullYear(),
      localBase.getUTCMonth(),
      localBase.getUTCDate() + 1
    ));
    const timeOfDayMs = ((localBase.getUTCHours() * 60 + localBase.getUTCMinutes()) * 60 + localBase.getUTCSeconds()) * 1e3 + localBase.getUTCMilliseconds();
    let year = currentDueDate.getUTCFullYear();
    let month = currentDueDate.getUTCMonth() + 1;
    for (let attempt = 0; attempt < 120; attempt++) {
      const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const dueDay = Math.min(monthlyDayOfMonth, lastDay);
      const dueAt = Date.UTC(year, month, dueDay, 3);
      const nextTriggerAt = dueAt - 24 * 60 * 60 * 1e3 + timeOfDayMs;
      if (nextTriggerAt > nowMs) return new Date(nextTriggerAt).toISOString();
      const nextMonth = new Date(Date.UTC(year, month + 1, 1));
      year = nextMonth.getUTCFullYear();
      month = nextMonth.getUTCMonth();
    }
    throw new Error("N\xE3o foi poss\xEDvel calcular o pr\xF3ximo lembrete mensal.");
  }
  const stepMs = recurrence === "weekly" ? 7 * 24 * 60 * 60 * 1e3 : 24 * 60 * 60 * 1e3;
  let nextMs = baseMs + stepMs;
  while (nextMs <= nowMs) {
    nextMs += stepMs;
  }
  return new Date(nextMs).toISOString();
}
__name(computeNextReminderTriggerAtUtc, "computeNextReminderTriggerAtUtc");
function generateReminderId(nowMs = Date.now()) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `rem_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  }
  return `rem_${nowMs.toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
__name(generateReminderId, "generateReminderId");
function mapRawToPushReminderDoc(docId, d) {
  return {
    id: docId,
    uid: String(d.uid ?? ""),
    title: String(d.title ?? "(sem t\xEDtulo)"),
    body: typeof d.body === "string" ? d.body : "",
    triggerAt: String(d.triggerAt ?? ""),
    timezone: typeof d.timezone === "string" && d.timezone ? d.timezone : "America/Sao_Paulo",
    recurrence: normalizeReminderRecurrence(d.recurrence, d.monthlyDayOfMonth),
    monthlyDayOfMonth: Number.isInteger(d.monthlyDayOfMonth) && d.monthlyDayOfMonth >= 1 && d.monthlyDayOfMonth <= 31 ? d.monthlyDayOfMonth : void 0,
    status: d.status === "sent" || d.status === "cancelled" || d.status === "pending" ? d.status : "pending",
    createdAt: typeof d.createdAt === "string" ? d.createdAt : "",
    sentAt: typeof d.sentAt === "string" ? d.sentAt : null,
    lastSentAt: typeof d.lastSentAt === "string" ? d.lastSentAt : null,
    url: typeof d.url === "string" && /^https:\/\//i.test(d.url) ? d.url : PWA_APP_BASE_URL
  };
}
__name(mapRawToPushReminderDoc, "mapRawToPushReminderDoc");
async function resolveFirestoreAuthBearer(env, userIdToken, fetcher, nowMs) {
  const projectId = (env.FIREBASE_PROJECT_ID ?? "meu-treino-2007").trim() || "meu-treino-2007";
  if (userIdToken && userIdToken.trim()) {
    return { projectId, bearerToken: userIdToken.trim() };
  }
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId);
  const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs);
  return { projectId, bearerToken: accessToken };
}
__name(resolveFirestoreAuthBearer, "resolveFirestoreAuthBearer");
async function listPushRemindersFromFirestore(projectId, bearerToken, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/pushReminders?pageSize=200`;
  const res = await fetcher(url, {
    headers: { Authorization: `Bearer ${bearerToken}` }
  });
  if (!res.ok) return [];
  const data = await res.json();
  const out = [];
  for (const raw of data.documents ?? []) {
    const parts = String(raw.name ?? "").split("/");
    const docId = parts[parts.length - 1];
    const d = decodeFirestoreDoc(raw);
    if (docId && d.uid && d.title && d.triggerAt) {
      out.push(mapRawToPushReminderDoc(docId, d));
    }
  }
  return out;
}
__name(listPushRemindersFromFirestore, "listPushRemindersFromFirestore");
async function writePushReminderToFirestore(projectId, bearerToken, reminder, fetcher) {
  const url = `${firestoreBaseUrl(projectId)}/pushReminders/${encodeURIComponent(reminder.id)}`;
  const res = await fetcher(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${bearerToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(
      encodeFirestoreFields({
        uid: reminder.uid,
        title: reminder.title,
        body: reminder.body,
        triggerAt: reminder.triggerAt,
        timezone: reminder.timezone,
        recurrence: reminder.recurrence,
        ...reminder.monthlyDayOfMonth ? { monthlyDayOfMonth: reminder.monthlyDayOfMonth } : {},
        status: reminder.status,
        createdAt: reminder.createdAt,
        sentAt: reminder.sentAt,
        lastSentAt: reminder.lastSentAt ?? null,
        url: reminder.url
      })
    )
  });
  if (!res.ok) {
    throw new Error(`Erro ao salvar lembrete no Firestore (HTTP ${res.status}).`);
  }
}
__name(writePushReminderToFirestore, "writePushReminderToFirestore");
async function create_push_reminder(params, uid, env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const title = String(params.title ?? params.titulo ?? "").trim();
  const rawDt = String(params.dateTime ?? params.triggerAt ?? params.inicio ?? "").trim();
  if (!title || !rawDt) {
    throw new Error("T\xEDtulo (title) e data/hora (dateTime) s\xE3o obrigat\xF3rios para create_push_reminder.");
  }
  const triggerAt = normalizeReminderTriggerAtUtc(rawDt);
  const rawRecurrence = typeof params.recurrence === "string" ? params.recurrence.trim().toLowerCase() : "none";
  if (rawRecurrence === "monthly" && (!Number.isInteger(params.monthlyDayOfMonth) || params.monthlyDayOfMonth < 1 || params.monthlyDayOfMonth > 31)) {
    throw new Error("Informe monthlyDayOfMonth (1 a 31) para um lembrete mensal.");
  }
  const recurrence = normalizeReminderRecurrence(rawRecurrence, params.monthlyDayOfMonth);
  const body = String(params.body ?? params.descricao ?? "").trim();
  const timezone = typeof params.timezone === "string" && params.timezone.trim() ? params.timezone.trim() : "America/Sao_Paulo";
  const url = typeof params.url === "string" && /^https:\/\//i.test(params.url.trim()) ? params.url.trim() : PWA_APP_BASE_URL;
  const { projectId, bearerToken } = await resolveFirestoreAuthBearer(
    env,
    deps.userIdToken,
    fetcher,
    nowMs
  );
  const reminder = {
    id: generateReminderId(nowMs),
    uid,
    title: title.slice(0, 200),
    body: body.slice(0, 1e3),
    triggerAt,
    timezone,
    recurrence,
    monthlyDayOfMonth: recurrence === "monthly" ? params.monthlyDayOfMonth : void 0,
    status: "pending",
    createdAt: new Date(nowMs).toISOString(),
    sentAt: null,
    lastSentAt: null,
    url
  };
  await writePushReminderToFirestore(projectId, bearerToken, reminder, fetcher);
  return {
    status: "created",
    reminder
  };
}
__name(create_push_reminder, "create_push_reminder");
async function list_push_reminders(_params, uid, env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const { projectId, bearerToken } = await resolveFirestoreAuthBearer(
    env,
    deps.userIdToken,
    fetcher,
    nowMs
  );
  const all = await listPushRemindersFromFirestore(projectId, bearerToken, fetcher);
  const pending = all.filter((r) => r.uid === uid && r.status === "pending").sort((a, b) => a.triggerAt.localeCompare(b.triggerAt));
  return {
    status: "listed",
    reminders: pending
  };
}
__name(list_push_reminders, "list_push_reminders");
async function cancel_push_reminder(params, uid, env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const targetId = String(params.id ?? "").trim();
  const targetTitle = String(params.title ?? params.titulo ?? "").trim();
  if (!targetId && !targetTitle) {
    throw new Error('Informe o "id" ou o "title" do lembrete para cancel_push_reminder.');
  }
  const { projectId, bearerToken } = await resolveFirestoreAuthBearer(
    env,
    deps.userIdToken,
    fetcher,
    nowMs
  );
  const all = await listPushRemindersFromFirestore(projectId, bearerToken, fetcher);
  const userPending = all.filter((r) => r.uid === uid && r.status === "pending");
  let found;
  if (targetId) {
    found = userPending.find((r) => r.id === targetId) ?? all.find((r) => r.uid === uid && r.id === targetId);
  }
  if (!found && targetTitle) {
    const q = normalizeForMatch(targetTitle);
    found = userPending.find((r) => normalizeForMatch(r.title) === q) ?? userPending.find((r) => normalizeForMatch(r.title).includes(q));
  }
  if (!found) {
    throw new Error(
      targetId ? `Lembrete "${targetId}" n\xE3o encontrado.` : `Nenhum lembrete pendente encontrado com o t\xEDtulo "${targetTitle}".`
    );
  }
  const cancelled = {
    ...found,
    status: "cancelled"
  };
  await writePushReminderToFirestore(projectId, bearerToken, cancelled, fetcher);
  return {
    status: "cancelled",
    reminder: cancelled
  };
}
__name(cancel_push_reminder, "cancel_push_reminder");
async function executePushReminderTool(toolName, args, uid, env, deps = {}) {
  try {
    if (toolName === "create_push_reminder") {
      return await create_push_reminder(args, uid, env, deps);
    }
    if (toolName === "list_push_reminders") {
      return await list_push_reminders(args, uid, env, deps);
    }
    if (toolName === "cancel_push_reminder") {
      return await cancel_push_reminder(args, uid, env, deps);
    }
    return { error: `Ferramenta de lembrete desconhecida: ${toolName}` };
  } catch (e) {
    return { error: e.message || "Erro ao processar lembrete push." };
  }
}
__name(executePushReminderTool, "executePushReminderTool");
async function processDuePushReminders(env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const projectId = (env.FIREBASE_PROJECT_ID ?? "meu-treino-2007").trim() || "meu-treino-2007";
  const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId);
  const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs);
  const allReminders = await listPushRemindersFromFirestore(projectId, accessToken, fetcher);
  const pendingReminders = allReminders.filter((r) => r.status === "pending");
  const dueReminders = pendingReminders.filter((r) => {
    const ts = Date.parse(r.triggerAt);
    return Number.isFinite(ts) && ts <= nowMs;
  });
  if (dueReminders.length === 0) {
    return {
      checkedCount: pendingReminders.length,
      dueCount: 0,
      pushesSent: 0,
      completedCount: 0,
      rescheduledCount: 0
    };
  }
  const allTokens = (await listFcmTokens(projectId, accessToken, fetcher)).filter((t) => t.enabled);
  let pushesSent = 0;
  let completedCount = 0;
  let rescheduledCount = 0;
  for (const reminder of dueReminders) {
    const userTokens = allTokens.filter((t) => t.uid === reminder.uid);
    const notifPayload = {
      title: `Lembrete: ${reminder.title}`,
      body: reminder.body || reminder.title,
      url: reminder.url || PWA_APP_BASE_URL,
      route: "assistente",
      newsId: reminder.id
    };
    for (const tokenDoc of userTokens) {
      const sendRes = await sendFcmNotificationToToken(
        projectId,
        accessToken,
        tokenDoc,
        notifPayload,
        fetcher
      );
      if (sendRes.ok) pushesSent++;
    }
    if (reminder.recurrence === "daily" || reminder.recurrence === "weekly" || reminder.recurrence === "monthly") {
      const nextTriggerAt = computeNextReminderTriggerAtUtc(
        reminder.triggerAt,
        reminder.recurrence,
        nowMs,
        reminder.monthlyDayOfMonth
      );
      await writePushReminderToFirestore(
        projectId,
        accessToken,
        {
          ...reminder,
          triggerAt: nextTriggerAt,
          sentAt: nowIso,
          lastSentAt: nowIso,
          status: "pending"
        },
        fetcher
      );
      rescheduledCount++;
    } else {
      await writePushReminderToFirestore(
        projectId,
        accessToken,
        {
          ...reminder,
          status: "sent",
          sentAt: nowIso
        },
        fetcher
      );
      completedCount++;
    }
  }
  return {
    checkedCount: pendingReminders.length,
    dueCount: dueReminders.length,
    pushesSent,
    completedCount,
    rescheduledCount
  };
}
__name(processDuePushReminders, "processDuePushReminders");

// src/ceturb.ts
var CETURB_ONIBUS_BASE_URL = "https://api.onibus.ceturb.es.gov.br";
var CETURB_PARTIDAS_BASE_URL = "https://api.partidas.ceturb.es.gov.br";
var GEOCONTROL_BASE_URL = "https://gvbus-previsao.geocontrol.com.br/pontual-previsao/Previsao";
var GEOCONTROL_ENDPOINTS = [
  "pesquisarPontosDeParada",
  "listarPontosDeParada",
  "obterEstimativasPorOrigem",
  "listarItinerarios",
  "getItinerario",
  "obterUltimaPosicaoDoVeiculo"
];
function isAllowedGeocontrolEndpoint(endpoint) {
  return GEOCONTROL_ENDPOINTS.includes(endpoint);
}
__name(isAllowedGeocontrolEndpoint, "isAllowedGeocontrolEndpoint");
var LINES_CACHE_TTL_MS = 6 * 60 * 6e4;
var SCHEDULES_CACHE_TTL_MS = 60 * 6e4;
var ITINERARY_CACHE_TTL_MS = 6 * 60 * 6e4;
var INTEGRATIONS_CACHE_TTL_MS = 12 * 60 * 6e4;
var ceturbMemoryCache = /* @__PURE__ */ new Map();
function resetCeturbCachesForTest() {
  ceturbMemoryCache.clear();
}
__name(resetCeturbCachesForTest, "resetCeturbCachesForTest");
function getCached(key, nowMs) {
  const entry = ceturbMemoryCache.get(key);
  if (!entry) return null;
  if (nowMs >= entry.expiresAt) {
    ceturbMemoryCache.delete(key);
    return null;
  }
  return entry.data;
}
__name(getCached, "getCached");
function setCached(key, data, ttlMs, nowMs) {
  if (ceturbMemoryCache.size > 400) {
    const oldestKey = ceturbMemoryCache.keys().next().value;
    if (oldestKey) ceturbMemoryCache.delete(oldestKey);
  }
  ceturbMemoryCache.set(key, { data, expiresAt: nowMs + ttlMs });
}
__name(setCached, "setCached");
function normalizeCeturbLineParam(raw) {
  const clean = (raw ?? "").trim().toUpperCase();
  if (!clean || !/^[0-9A-Z]{1,6}$/.test(clean)) return null;
  const isNumeric = /^\d+$/.test(clean);
  if (isNumeric) {
    const num = Number.parseInt(clean, 10);
    const padded2 = String(num).padStart(4, "0");
    return { padded: padded2, pathSegment: String(num), isNumeric: true };
  }
  const padded = clean.padStart(4, "0");
  return { padded, pathSegment: clean, isNumeric: false };
}
__name(normalizeCeturbLineParam, "normalizeCeturbLineParam");
var DEFAULT_TEMPORAL_INTEGRATIONS = [
  {
    codigo: 101,
    linha1: 500,
    linha_origem: "500",
    linha_origem_completo: "500 - T. VILA VELHA / T. ITACIB\xC1 VIA 3\xAA PONTE",
    tp_origem: "Troncal",
    linha2: 508,
    linha_destino: "508",
    linha_destino_completo: "508 - T. LARANJEIRAS / T. ITAPARICA VIA 3\xAA PONTE / RETA DA PENHA",
    tp_destino: "Troncal",
    local: "Av. Vit\xF3ria / Ifes Campus Vit\xF3ria (Jucutuquara) e Pra\xE7a do Cau\xEA",
    tempo_para_integracao: "01:30",
    tempo: "90 min",
    origem: "PIT / Cart\xE3o GV",
    dt_atualizacao: "2026-01-15"
  },
  {
    codigo: 102,
    linha1: 501,
    linha_origem: "501",
    linha_origem_completo: "501 - T. JACARA\xCDPE / T. ITAPARICA VIA T. CARAPINA / 3\xAA PONTE",
    tp_origem: "Troncal",
    linha2: 503,
    linha_destino: "503",
    linha_destino_completo: "503 - T. LARANJEIRAS / T. VILA VELHA VIA CAMBURI / Av. VIT\xD3RIA",
    tp_destino: "Troncal",
    local: "Av. Fernando Ferrari (UFES) / Reta da Penha / Av. Vit\xF3ria (Ifes)",
    tempo_para_integracao: "01:30",
    tempo: "90 min",
    origem: "PIT / Cart\xE3o GV",
    dt_atualizacao: "2026-01-15"
  },
  {
    codigo: 103,
    linha1: 506,
    linha_origem: "506",
    linha_origem_completo: "506 - T. LARANJEIRAS / T. ITACIB\xC1 VIA MARU\xCDPE / E. PORTO",
    tp_origem: "Troncal",
    linha2: 507,
    linha_destino: "507",
    linha_destino_completo: "507 - T. LARANJEIRAS / T. IBES VIA RETA DA PENHA / 3\xAA PONTE",
    tp_destino: "Troncal",
    local: "Av. Fernando Ferrari / Reta da Penha / Av. Maru\xEDpe",
    tempo_para_integracao: "01:30",
    tempo: "90 min",
    origem: "PIT / Cart\xE3o GV",
    dt_atualizacao: "2026-01-15"
  },
  {
    codigo: 104,
    linha1: 504,
    linha_origem: "504",
    linha_origem_completo: "504 - T. JACARA\xCDPE / T. ITACIB\xC1 VIA RETA DA PENHA",
    tp_origem: "Troncal",
    linha2: 515,
    linha_destino: "515",
    linha_destino_completo: "515 - T. LARANJEIRAS / T. CAMPO GRANDE VIA BEIRA MAR",
    tp_destino: "Troncal",
    local: "Av. Marechal Mascarenhas de Moraes (Beira-Mar) / Centro de Vit\xF3ria / Ifes",
    tempo_para_integracao: "01:30",
    tempo: "90 min",
    origem: "PIT / Cart\xE3o GV",
    dt_atualizacao: "2026-01-15"
  },
  {
    codigo: 105,
    linha1: 510,
    linha_origem: "510",
    linha_origem_completo: "510 - T. CARAPINA / T. ITAPARICA VIA CAMBURI / 3\xAA PONTE",
    tp_origem: "Troncal",
    linha2: 520,
    linha_destino: "520",
    linha_destino_completo: "520 - T. CARAPINA / T. VILA VELHA VIA RETA DA PENHA / 3\xAA PONTE",
    tp_destino: "Troncal",
    local: "Shopping Vit\xF3ria / Pra\xE7a do Cau\xEA / Praia do Canto",
    tempo_para_integracao: "01:30",
    tempo: "90 min",
    origem: "PIT / Cart\xE3o GV",
    dt_atualizacao: "2026-01-15"
  },
  {
    codigo: 106,
    linha1: 401,
    linha_origem: "0401",
    linha_origem_completo: "401 - AQUAVI\xC1RIO: ESTA\xC7\xC3O PRA\xC7A DO PAPA / ESTA\xC7\xC3O PRAINHA",
    tp_origem: "Aquavi\xE1rio",
    linha2: 500,
    linha_destino: "500",
    linha_destino_completo: "500 / 503 / 508 / 515 - LINHAS TRANSCOL (CONEX\xC3O CART\xC3O GV)",
    tp_destino: "Troncal",
    local: "Esta\xE7\xE3o Pra\xE7a do Papa (Enseada do Su\xE1), Esta\xE7\xE3o Prainha (Vila Velha) e Esta\xE7\xE3o Porto de Santana (Cariacica)",
    tempo_para_integracao: "01:30",
    tempo: "90 min",
    origem: "Aquavi\xE1rio GV / Transcol",
    dt_atualizacao: "2026-01-15"
  },
  {
    codigo: 107,
    linha1: 103,
    linha_origem: "103",
    linha_origem_completo: "LINHAS MUNICIPAIS DE VIT\xD3RIA (VERDINHO) INTEGRADA AO TRANSCOL",
    tp_origem: "Municipal / Alimentadora",
    linha2: 503,
    linha_destino: "503",
    linha_destino_completo: "LINHAS TRONCAIS TRANSCOL (SENTIDO COMPLEMENTAR COM CART\xC3O GV)",
    tp_destino: "Troncal",
    local: "Corredores de Vit\xF3ria (Av. Vit\xF3ria, Reta da Penha, Maru\xEDpe, Beira-Mar, Camburi e Santo Ant\xF4nio)",
    tempo_para_integracao: "01:30",
    tempo: "90 min",
    origem: "Sistema Integrado GVBus",
    dt_atualizacao: "2026-01-15"
  }
];
var DEFAULT_CETURB_FARES = {
  updatedAt: "2026-01-12",
  currency: "BRL",
  rulesSummary: [
    "Integra\xE7\xE3o temporal com Cart\xE3o GV (Comum, Vale-Transporte ou Estudante): permite embarcar em outro \xF4nibus ou modal fora dos terminais sem pagar nova passagem dentro da janela de at\xE9 90 minutos (ou at\xE9 120 min em conex\xF5es metropolitanas longas), desde que n\xE3o seja na mesma linha nem em sentido oposto imediato.",
    "O pagamento no Sistema Transcol e Aquavi\xE1rio \xE9 100% eletr\xF4nico (Cart\xE3o GV, QR Code App Kim+, Cart\xE3o de D\xE9bito/Cr\xE9dito por aproxima\xE7\xE3o NFC).",
    "Aos domingos e feriados nacionais/estaduais, o Cart\xE3o GV aplica tarifa reduzida promocional no Sistema Transcol."
  ],
  modals: [
    {
      id: "transcol-util",
      modal: "Sistema Transcol (Dias \xDAteis e S\xE1bados)",
      category: "Transcol",
      price: 4.7,
      studentPrice: 2.35,
      integrationWindowMinutes: 90,
      paymentMethods: ["Cart\xE3o GV", "Kim+ QR Code", "NFC Cr\xE9dito/D\xE9bito"],
      notes: "Tarifa \xFAnica integrada nos 10 terminais urbanos e integra\xE7\xE3o temporal via Cart\xE3o GV."
    },
    {
      id: "transcol-domingo",
      modal: "Sistema Transcol (Domingos e Feriados)",
      category: "Transcol",
      price: 4.1,
      studentPrice: 2.05,
      integrationWindowMinutes: 90,
      paymentMethods: ["Cart\xE3o GV", "Kim+ QR Code"],
      notes: "Tarifa reduzida aos domingos e feriados com Cart\xE3o GV."
    },
    {
      id: "aquaviario",
      modal: "Sistema Aquavi\xE1rio GV (Lanchas)",
      category: "Aquavi\xE1rio",
      price: 4.7,
      studentPrice: 2.35,
      integrationWindowMinutes: 90,
      paymentMethods: ["Cart\xE3o GV"],
      notes: "Mesma tarifa do Transcol e integra\xE7\xE3o temporal gratuita de at\xE9 90 min com os \xF4nibus Transcol."
    },
    {
      id: "bikegv",
      modal: "Bike GV (Integrado ao Cart\xE3o GV)",
      category: "Bike GV",
      price: 0,
      studentPrice: 0,
      integrationWindowMinutes: 60,
      paymentMethods: ["App Bike GV + Cart\xE3o GV"],
      notes: "Viagens de at\xE9 60 minutos integradas ao Cart\xE3o GV para conex\xE3o com paradas e terminais."
    }
  ]
};
async function fetchJsonSafe(url, fetcher, headers = {}) {
  try {
    const res = await fetcher(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "MeuTreinoPWA-CeturbProxy/1.0",
        ...headers
      }
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 502, data: null };
  }
}
__name(fetchJsonSafe, "fetchJsonSafe");
async function handleCeturbProxyRequest(url, request, corsHeaders, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  if (request.method !== "GET") {
    return new Response(
      JSON.stringify({ error: "error: m\xE9todo n\xE3o permitido nas rotas /ceturb/* (use GET)." }),
      {
        status: 405,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          ...corsHeaders
        }
      }
    );
  }
  const respond = /* @__PURE__ */ __name((status, body, maxAgeSec = 3600) => {
    const headers = {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders
    };
    if (status === 200 && maxAgeSec > 0) {
      headers["Cache-Control"] = `public, max-age=${maxAgeSec}, s-maxage=${maxAgeSec}`;
    }
    return new Response(JSON.stringify(body), { status, headers });
  }, "respond");
  if (url.pathname === "/ceturb/lines") {
    const tipo = (url.searchParams.get("tipo") ?? "T").trim().toUpperCase() === "S" ? "S" : "T";
    const cacheKey = `lines:${tipo}`;
    const cached = getCached(cacheKey, nowMs);
    if (cached) {
      return respond(200, { lines: cached, cached: true, source: "ceturb-api" }, 3600);
    }
    const upstream = await fetchJsonSafe(
      `${CETURB_ONIBUS_BASE_URL}/api/ConsultaLinha?Tipo_Linha=${encodeURIComponent(tipo)}`,
      fetcher
    );
    if (!upstream.ok || !Array.isArray(upstream.data)) {
      return respond(
        502,
        { error: "error: falha ao consultar linhas na API da Ceturb-ES." },
        0
      );
    }
    setCached(cacheKey, upstream.data, LINES_CACHE_TTL_MS, nowMs);
    return respond(200, { lines: upstream.data, cached: false, source: "ceturb-api" }, 3600);
  }
  if (url.pathname === "/ceturb/schedules") {
    const norm = normalizeCeturbLineParam(url.searchParams.get("line"));
    if (!norm) {
      return respond(400, { error: 'error: par\xE2metro "line" inv\xE1lido ou ausente.' }, 0);
    }
    const cacheKey = `sched:${norm.padded}`;
    const cached = getCached(cacheKey, nowMs);
    if (cached) {
      return respond(
        200,
        {
          line: norm.padded,
          schedules: cached.schedules,
          observations: cached.observations,
          cached: true
        },
        1800
      );
    }
    const schedUrl = norm.isNumeric ? `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarios/${encodeURIComponent(norm.pathSegment)}` : `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarios?Linha=${encodeURIComponent(norm.padded)}`;
    const obseUrl = norm.isNumeric ? `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarioObse/${encodeURIComponent(norm.pathSegment)}` : `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarioObse?Linha=${encodeURIComponent(norm.padded)}`;
    const [schedRes, obseRes] = await Promise.all([
      fetchJsonSafe(schedUrl, fetcher),
      fetchJsonSafe(obseUrl, fetcher)
    ]);
    let schedules = Array.isArray(schedRes.data) ? schedRes.data : [];
    if (schedules.length === 0 && norm.isNumeric) {
      const altRes = await fetchJsonSafe(
        `${CETURB_ONIBUS_BASE_URL}/api/BuscaHorarios?Linha=${encodeURIComponent(norm.padded)}`,
        fetcher
      );
      if (Array.isArray(altRes.data) && altRes.data.length > 0) {
        schedules = altRes.data;
      }
    }
    if (!schedRes.ok && schedules.length === 0) {
      return respond(
        502,
        { error: `error: falha ao consultar hor\xE1rios da linha ${norm.padded} na Ceturb-ES.` },
        0
      );
    }
    const observations = Array.isArray(obseRes.data) ? obseRes.data : [];
    const payload = { schedules, observations };
    setCached(cacheKey, payload, SCHEDULES_CACHE_TTL_MS, nowMs);
    return respond(
      200,
      {
        line: norm.padded,
        schedules,
        observations,
        cached: false
      },
      1800
    );
  }
  if (url.pathname === "/ceturb/itinerary") {
    const norm = normalizeCeturbLineParam(url.searchParams.get("line"));
    if (!norm) {
      return respond(400, { error: 'error: par\xE2metro "line" inv\xE1lido ou ausente.' }, 0);
    }
    const cacheKey = `itin:${norm.padded}`;
    const cached = getCached(cacheKey, nowMs);
    if (cached) {
      return respond(200, { line: norm.padded, itinerary: cached, cached: true }, 3600);
    }
    const itinUrl = norm.isNumeric ? `${CETURB_ONIBUS_BASE_URL}/api/BuscaItinerarios/${encodeURIComponent(norm.pathSegment)}` : `${CETURB_ONIBUS_BASE_URL}/api/BuscaItinerarios?Linha=${encodeURIComponent(norm.padded)}`;
    const itinRes = await fetchJsonSafe(itinUrl, fetcher);
    let itinerary = Array.isArray(itinRes.data) ? itinRes.data : [];
    if (itinerary.length === 0 && norm.isNumeric) {
      const altRes = await fetchJsonSafe(
        `${CETURB_ONIBUS_BASE_URL}/api/BuscaItinerarios?Linha=${encodeURIComponent(norm.padded)}`,
        fetcher
      );
      if (Array.isArray(altRes.data) && altRes.data.length > 0) {
        itinerary = altRes.data;
      }
    }
    if (!itinRes.ok && itinerary.length === 0) {
      return respond(
        502,
        { error: `error: falha ao consultar itiner\xE1rio da linha ${norm.padded} na Ceturb-ES.` },
        0
      );
    }
    setCached(cacheKey, itinerary, ITINERARY_CACHE_TTL_MS, nowMs);
    return respond(200, { line: norm.padded, itinerary, cached: false }, 3600);
  }
  if (url.pathname === "/ceturb/integrations") {
    const cacheKey = "integrations:all";
    const cached = getCached(cacheKey, nowMs);
    if (cached) {
      return respond(200, { integrations: cached, cached: true }, 3600);
    }
    const upstream = await fetchJsonSafe(
      `${CETURB_PARTIDAS_BASE_URL}/api/transcolintegracaotemporal/ObterTodasAsIntegracoesTemporais`,
      fetcher
    );
    const rawList = upstream.ok && upstream.data && typeof upstream.data === "object" && Array.isArray(upstream.data.dados) ? upstream.data.dados : Array.isArray(upstream.data) ? upstream.data : null;
    const integrations = rawList && rawList.length > 0 ? rawList : DEFAULT_TEMPORAL_INTEGRATIONS;
    setCached(cacheKey, integrations, INTEGRATIONS_CACHE_TTL_MS, nowMs);
    return respond(
      200,
      {
        integrations,
        source: rawList && rawList.length > 0 ? "ceturb-partidas-api" : "ceturb-pit-reference",
        cached: false
      },
      3600
    );
  }
  if (url.pathname === "/ceturb/fares") {
    return respond(200, DEFAULT_CETURB_FARES, 3600);
  }
  return respond(404, { error: "error: rota Ceturb n\xE3o encontrada." }, 0);
}
__name(handleCeturbProxyRequest, "handleCeturbProxyRequest");
async function handleGeocontrolProxyRequest(url, request, corsHeaders, deps = {}) {
  const rawEndpoint = url.pathname.match(/^\/geocontrol\/([^/]+)$/)?.[1];
  if (!rawEndpoint) {
    return new Response(JSON.stringify({ error: "Endpoint Geocontrol ausente ou inv\xE1lido." }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders }
    });
  }
  let endpoint;
  try {
    endpoint = decodeURIComponent(rawEndpoint);
  } catch {
    return new Response(JSON.stringify({ error: "Endpoint Geocontrol inv\xE1lido." }), {
      status: 400,
      headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders }
    });
  }
  const noStore = endpoint === "obterEstimativasPorOrigem" || endpoint === "obterUltimaPosicaoDoVeiculo";
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    Vary: "Origin",
    ...corsHeaders
  };
  if (noStore) headers["Cache-Control"] = "no-store";
  const respond = /* @__PURE__ */ __name((status, body2) => new Response(JSON.stringify(body2), { status, headers }), "respond");
  if (!isAllowedGeocontrolEndpoint(endpoint)) {
    return respond(403, { error: "Endpoint Geocontrol n\xE3o autorizado." });
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== "POST") {
    return respond(405, { error: "M\xE9todo n\xE3o permitido nas rotas /geocontrol/* (use POST)." });
  }
  let body;
  try {
    body = await request.text();
    if (body.trim()) JSON.parse(body);
    else body = "{}";
  } catch {
    return respond(400, { error: "O corpo da requisi\xE7\xE3o deve ser um JSON v\xE1lido." });
  }
  try {
    const upstream = await (deps.fetcher ?? fetch)(
      `${GEOCONTROL_BASE_URL}/${encodeURIComponent(endpoint)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body
      }
    );
    const responseBody = await upstream.text();
    const bodyForResponse = upstream.status === 204 || upstream.status === 205 || upstream.status === 304 ? null : responseBody || null;
    return new Response(bodyForResponse, {
      status: upstream.status,
      headers: {
        ...headers,
        "Content-Type": upstream.headers.get("Content-Type") ?? "application/json; charset=utf-8"
      }
    });
  } catch {
    return respond(502, { error: "Falha ao consultar o servi\xE7o Geocontrol." });
  }
}
__name(handleGeocontrolProxyRequest, "handleGeocontrolProxyRequest");

// src/moodle.ts
var MOODLE_ATTEMPT_WINDOW_MS = 60 * 60 * 1e3;
var MOODLE_MAX_ATTEMPTS = 5;
var MoodleAttemptLimiter = class {
  constructor(state) {
    this.state = state;
    this.state.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, attempted_at INTEGER NOT NULL)"
    );
  }
  state;
  static {
    __name(this, "MoodleAttemptLimiter");
  }
  async fetch(request) {
    if (request.method !== "POST") {
      return Response.json({ allowed: false }, { status: 405 });
    }
    let nowMs;
    try {
      const body = await request.json();
      if (typeof body.nowMs !== "number" || !Number.isFinite(body.nowMs)) {
        return Response.json({ allowed: false }, { status: 400 });
      }
      nowMs = body.nowMs;
    } catch {
      return Response.json({ allowed: false }, { status: 400 });
    }
    this.state.storage.sql.exec("DELETE FROM attempts WHERE attempted_at <= ?", nowMs - MOODLE_ATTEMPT_WINDOW_MS);
    const attempts = this.state.storage.sql.exec(
      "SELECT COUNT(*) AS count FROM attempts"
    ).toArray()[0]?.count ?? 0;
    if (attempts >= MOODLE_MAX_ATTEMPTS) {
      return Response.json({ allowed: false });
    }
    this.state.storage.sql.exec("INSERT INTO attempts (attempted_at) VALUES (?)", nowMs);
    return Response.json({ allowed: true });
  }
};

// src/index.ts
var DEFAULT_OWNER_UID = "tH4A7sYnH1WDUdBVDd1mfltMPdj2";
var OWNER_DAILY_MSG_LIMIT = 150;
var OWNER_DAILY_PHOTO_LIMIT = 30;
var SECONDARY_DAILY_MSG_LIMIT = 40;
var SECONDARY_DAILY_PHOTO_LIMIT = 10;
var CALENDAR_TOOL_NAMES = /* @__PURE__ */ new Set([
  "criar_evento",
  "listar_eventos",
  "editar_evento",
  "apagar_evento"
]);
var OWNER_ONLY_TOOL_NAMES = /* @__PURE__ */ new Set(["propose_expense", "get_expense_summary"]);
var GOOGLE_JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
var GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
var GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";
var DEFAULT_TRANSCRIBE_MODEL = "whisper-large-v3-turbo";
var MAX_AUDIO_BODY_BYTES = 10 * 1024 * 1024;
var MIN_AUDIO_FILE_BYTES = 256;
var GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
var GOOGLE_CALENDAR_EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
var CALENDAR_TIMEZONE = "America/Sao_Paulo";
var MOODLE_MAX_BODY_BYTES = 64 * 1024;
var MAX_BODY_BYTES = 64 * 1024;
var MAX_IMAGE_BODY_BYTES = 15e5;
var DEFAULT_VISION_MODEL = "qwen/qwen3.6-27b";
var MEAL_IMAGE_DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
var MEAL_ANALYSIS_PROMPT = `Voc\xEA \xE9 um nutricionista. Analise a foto do prato e estime os alimentos vis\xEDveis e a por\xE7\xE3o de cada um.
Responda APENAS com JSON v\xE1lido, sem texto antes ou depois, exatamente neste formato:
{"itens":[{"nome":"","gramas":0,"kcal":0,"proteina_g":0,"carbo_g":0,"gordura_g":0,"confianca":"alta|media|baixa"}]}
Regras: nomes em portugu\xEAs do Brasil; valores num\xE9ricos (n\xE3o strings) para a por\xE7\xE3o total vis\xEDvel de cada item; "confianca" deve ser "alta", "media" ou "baixa". Se a imagem n\xE3o tiver comida, responda {"itens":[]}.`;
var ASSISTANT_PHOTO_PROMPT = `Analise a foto e o texto opcional e retorne apenas JSON com uma inten\xE7\xE3o e uma proposta:
{"intent":"meal|expense|event|unclear","meal":{"date":"AAAA-MM-DD","type":"cafe|almoco|jantar|lanche","items":[{"name":"","qty":"","kcal":0,"p":0,"c":0,"g":0}]},"expense":{"date":"AAAA-MM-DD","amountCents":0,"category":"","merchant":""},"event":{"title":"","startAt":"ISO-8601 com fuso America/Sao_Paulo","endAt":"","location":"","description":""},"message":""}
Escolha meal para alimento/refei\xE7\xE3o, expense para recibo/nota/comprovante e event para compromisso, agenda, prova ou prazo; se n\xE3o for poss\xEDvel identificar os dados essenciais, use unclear e explique brevemente em message.
Para refei\xE7\xE3o, estime apenas alimentos vis\xEDveis e por\xE7\xF5es. Para gasto, extraia somente valor total em centavos, categoria, estabelecimento e data. NUNCA extraia, reproduza ou retorne n\xFAmero de cart\xE3o, CPF, conta, ag\xEAncia, chave PIX ou dado banc\xE1rio; n\xE3o inclua texto OCR bruto.
Para evento, t\xEDtulo e data/hora s\xE3o obrigat\xF3rios. N\xE3o crie nem salve nada; apenas produza uma proposta. Use portugu\xEAs do Brasil e n\xE3o invente campos ileg\xEDveis.`;
var FACULTY_SCHEDULE_ANALYSIS_PROMPT = `Leia a grade de hor\xE1rios das aulas na imagem. N\xE3o invente dados ileg\xEDveis; use strings vazias para campos ausentes e null para professor ausente.
Responda APENAS com JSON v\xE1lido, sem texto antes ou depois, exatamente neste formato:
{"aulas":[{"disciplina":"","dia":"segunda-feira","inicio":"08:00","fim":"10:00","sala":"","professor":null}]}
Use o nome do dia em portugu\xEAs, hor\xE1rio 24h HH:mm, e inclua uma aula por linha/hor\xE1rio vis\xEDvel. Se n\xE3o houver aulas leg\xEDveis, responda {"aulas":[]}.`;
var MAX_MESSAGES = 40;
var MAX_MESSAGE_CHARS = 12e3;
var MAX_TOKENS_CEILING = 1024;
var DEFAULT_MAX_TOKENS = 800;
var DEFAULT_MODEL = "openai/gpt-oss-120b";
var DEFAULT_FALLBACK_MODEL = "llama-3.3-70b-versatile";
var DEFAULT_REASONING_EFFORT = "medium";
var FIRESTORE_KEY_CACHE_TTL_MS = 5 * 6e4;
var VALID_REASONING_EFFORTS = /* @__PURE__ */ new Set(["low", "medium", "high"]);
var ALLOWED_TOP_FIELDS = /* @__PURE__ */ new Set([
  "messages",
  "tools",
  "tool_choice",
  "temperature",
  "max_tokens",
  "stream",
  "calendar_action",
  "reminder_action"
]);
var ALLOWED_ROLES = /* @__PURE__ */ new Set(["system", "user", "assistant", "tool"]);
var jwksCache = null;
var memoryRateBuckets = /* @__PURE__ */ new Map();
var memoryDailyQuotaBuckets = /* @__PURE__ */ new Map();
var memorySuggestionCache = /* @__PURE__ */ new Map();
var googleAccessTokenCache = null;
function resetWorkerCachesForTest() {
  jwksCache = null;
  memoryRateBuckets.clear();
  memoryDailyQuotaBuckets.clear();
  memorySuggestionCache.clear();
  googleAccessTokenCache = null;
  resetIfesCachesForTest();
  resetCeturbCachesForTest();
}
__name(resetWorkerCachesForTest, "resetWorkerCachesForTest");
function isOwnerUid(uid, env) {
  const cleanUid = (uid ?? "").trim();
  if (!cleanUid) return false;
  const owner = (env.OWNER_UID ?? env.ALLOWED_UID?.split(",")[0] ?? DEFAULT_OWNER_UID).trim();
  if (!owner || owner === "*" || owner === "[SEU_UID]" || owner === "[COLE_SEU_UID_AQUI]") {
    return false;
  }
  return cleanUid === owner;
}
__name(isOwnerUid, "isOwnerUid");
function isUidAllowed(uid, env) {
  const cleanUid = (uid ?? "").trim();
  if (!cleanUid || cleanUid === "*" || cleanUid.toLowerCase() === "any") return false;
  const rawSource = env.ALLOWED_UIDS !== void 0 ? env.ALLOWED_UIDS : env.ALLOWED_UID !== void 0 ? env.ALLOWED_UID : "";
  const raw = String(rawSource ?? "").trim();
  if (!raw) return false;
  const tokens = raw.split(",").map((s) => s.trim()).filter(
    (s) => Boolean(s) && s !== "*" && s.toLowerCase() !== "any" && s !== "[SEU_UID]" && s !== "[COLE_SEU_UID_AQUI]"
  );
  if (tokens.length === 0) return false;
  return tokens.includes(cleanUid);
}
__name(isUidAllowed, "isUidAllowed");
function isValidGroqApiKey(value) {
  if (typeof value !== "string") return false;
  if (!value.startsWith("gsk_")) return false;
  if (value.length < 20 || value.length > 200) return false;
  if (/\s/.test(value)) return false;
  return /^gsk_[A-Za-z0-9_-]+$/.test(value);
}
__name(isValidGroqApiKey, "isValidGroqApiKey");
function buildFirestoreUserDocUrl(projectId, uid) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/users/${encodeURIComponent(uid)}`;
}
__name(buildFirestoreUserDocUrl, "buildFirestoreUserDocUrl");
function resolveGroqApiKey(env) {
  const secretKey = env.GROQ_API_KEY?.trim();
  if (!secretKey || !isValidGroqApiKey(secretKey)) {
    throw new Error("chave do assistente n\xE3o configurada");
  }
  return secretKey;
}
__name(resolveGroqApiKey, "resolveGroqApiKey");
function parseMaxAgeSeconds(cacheControl) {
  if (!cacheControl) return 3600;
  const m = cacheControl.match(/max-age=(\d+)/i);
  if (!m) return 3600;
  const sec = Number.parseInt(m[1], 10);
  return Number.isFinite(sec) && sec > 0 ? sec : 3600;
}
__name(parseMaxAgeSeconds, "parseMaxAgeSeconds");
async function getGoogleJwks(fetcher = fetch, nowMs = Date.now()) {
  if (jwksCache && nowMs < jwksCache.expiresAt) {
    return jwksCache.keys;
  }
  const res = await fetcher(GOOGLE_JWKS_URL);
  if (!res.ok) {
    throw new Error("Falha ao obter chaves p\xFAblicas de verifica\xE7\xE3o.");
  }
  const ttlSec = parseMaxAgeSeconds(res.headers.get("cache-control"));
  const body = await res.json();
  if (!body || !Array.isArray(body.keys) || body.keys.length === 0) {
    throw new Error("Formato de JWKS inv\xE1lido.");
  }
  jwksCache = {
    keys: body.keys,
    expiresAt: nowMs + ttlSec * 1e3
  };
  return jwksCache.keys;
}
__name(getGoogleJwks, "getGoogleJwks");
function base64UrlToUint8Array(b64url) {
  const pad = "===".slice((b64url.length + 3) % 4);
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
__name(base64UrlToUint8Array, "base64UrlToUint8Array");
function decodeJwtSegment(seg) {
  const bytes = base64UrlToUint8Array(seg);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json);
}
__name(decodeJwtSegment, "decodeJwtSegment");
async function verifyFirebaseIdToken(token, projectId, fetcher = fetch, nowMs = Date.now()) {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new Error("Token JWT malformado.");
  }
  let header;
  let payload;
  try {
    header = decodeJwtSegment(parts[0]);
    payload = decodeJwtSegment(parts[1]);
  } catch {
    throw new Error("Cabe\xE7alho ou payload do JWT inv\xE1lido.");
  }
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new Error("Algoritmo ou kid do JWT inv\xE1lido.");
  }
  const nowSec = Math.floor(nowMs / 1e3);
  const expectedIss = `https://securetoken.google.com/${projectId}`;
  if (payload.iss !== expectedIss) {
    throw new Error("Emissor (iss) do token inv\xE1lido.");
  }
  if (payload.aud !== projectId) {
    throw new Error("Audi\xEAncia (aud) do token inv\xE1lida.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Token expirado.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 60) {
    throw new Error("Timestamp de emiss\xE3o (iat) inv\xE1lido.");
  }
  if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
    throw new Error("Subject (sub) ausente no token.");
  }
  const keys = await getGoogleJwks(fetcher, nowMs);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    throw new Error("Chave p\xFAblica (kid) n\xE3o encontrada no JWKS.");
  }
  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToUint8Array(parts[2]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    signature,
    signedData
  );
  if (!valid) {
    throw new Error("Assinatura do token inv\xE1lida.");
  }
  return payload;
}
__name(verifyFirebaseIdToken, "verifyFirebaseIdToken");
async function checkRateLimit(uid, env, nowMs = Date.now()) {
  if (env.RATE_LIMITER) {
    const res = await env.RATE_LIMITER.limit({ key: uid });
    return res.success;
  }
  const maxPerMin = Math.max(1, Number.parseInt(env.RATE_LIMIT_PER_MIN ?? "20", 10) || 20);
  const minuteBucket = Math.floor(nowMs / 6e4);
  if (env.RATE_LIMIT_KV) {
    const kvKey = `rl:${uid}:${minuteBucket}`;
    const raw = await env.RATE_LIMIT_KV.get(kvKey);
    const count = raw ? Number.parseInt(raw, 10) || 0 : 0;
    if (count >= maxPerMin) return false;
    await env.RATE_LIMIT_KV.put(kvKey, String(count + 1), { expirationTtl: 120 });
    return true;
  }
  const existing = memoryRateBuckets.get(uid);
  if (!existing || nowMs - existing.windowStartMs >= 6e4) {
    memoryRateBuckets.set(uid, { count: 1, windowStartMs: nowMs });
    return true;
  }
  if (existing.count >= maxPerMin) {
    return false;
  }
  existing.count += 1;
  return true;
}
__name(checkRateLimit, "checkRateLimit");
function formatSaoPauloDayKey(nowMs = Date.now()) {
  const spDate = new Date(nowMs - 3 * 36e5);
  return spDate.toISOString().slice(0, 10);
}
__name(formatSaoPauloDayKey, "formatSaoPauloDayKey");
function getDailyQuotaLimit(uid, kind, env) {
  const owner = isOwnerUid(uid, env);
  if (kind === "photo") {
    return owner ? OWNER_DAILY_PHOTO_LIMIT : SECONDARY_DAILY_PHOTO_LIMIT;
  }
  return owner ? OWNER_DAILY_MSG_LIMIT : SECONDARY_DAILY_MSG_LIMIT;
}
__name(getDailyQuotaLimit, "getDailyQuotaLimit");
function buildFirestoreQuotaDocUrl(projectId, uid, dayKey, kind) {
  const docId = `${uid}_${dayKey}_${kind}`;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/usageQuotas/${encodeURIComponent(docId)}`;
}
__name(buildFirestoreQuotaDocUrl, "buildFirestoreQuotaDocUrl");
async function checkAndConsumeDailyQuota(uid, kind, env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const dayKey = formatSaoPauloDayKey(nowMs);
  const limit = getDailyQuotaLimit(uid, kind, env);
  const kvKey = `quota:${kind}:${uid}:${dayKey}`;
  if (env.RATE_LIMIT_KV) {
    const raw = await env.RATE_LIMIT_KV.get(kvKey);
    const count2 = raw ? Number.parseInt(raw, 10) || 0 : 0;
    if (count2 >= limit) {
      return { allowed: false, limit, used: count2 };
    }
    await env.RATE_LIMIT_KV.put(kvKey, String(count2 + 1), { expirationTtl: 172800 });
    return { allowed: true, limit, used: count2 + 1 };
  }
  if (env.FCM_SERVICE_ACCOUNT && env.FCM_SERVICE_ACCOUNT.trim()) {
    const projectId = (env.FIREBASE_PROJECT_ID ?? "meu-treino-2007").trim() || "meu-treino-2007";
    const sa = parseServiceAccountSecret(env.FCM_SERVICE_ACCOUNT, projectId);
    const accessToken = await getServiceAccountAccessToken(sa, fetcher, nowMs);
    const docUrl = buildFirestoreQuotaDocUrl(projectId, uid, dayKey, kind);
    let count2 = 0;
    const getRes = await fetcher(docUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" }
    });
    if (getRes.ok) {
      const docJson = await getRes.json();
      const rawInt = docJson?.fields?.count?.integerValue;
      const rawDbl = docJson?.fields?.count?.doubleValue;
      count2 = rawInt !== void 0 ? Number.parseInt(String(rawInt), 10) || 0 : typeof rawDbl === "number" ? rawDbl : 0;
    }
    if (count2 >= limit) {
      return { allowed: false, limit, used: count2 };
    }
    const nextCount = count2 + 1;
    await fetcher(docUrl, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        fields: {
          uid: { stringValue: uid },
          day: { stringValue: dayKey },
          kind: { stringValue: kind },
          count: { integerValue: String(nextCount) },
          updatedAt: { stringValue: new Date(nowMs).toISOString() }
        }
      })
    });
    return { allowed: true, limit, used: nextCount };
  }
  const count = memoryDailyQuotaBuckets.get(kvKey) ?? 0;
  if (count >= limit) {
    return { allowed: false, limit, used: count };
  }
  memoryDailyQuotaBuckets.set(kvKey, count + 1);
  return { allowed: true, limit, used: count + 1 };
}
__name(checkAndConsumeDailyQuota, "checkAndConsumeDailyQuota");
function getAllowedOrigins(env) {
  const raw = env.ALLOWED_ORIGINS ?? "https://ianrtaniguchi.github.io,http://localhost:5173";
  return new Set(
    raw.split(",").map((s) => s.trim()).filter(Boolean)
  );
}
__name(getAllowedOrigins, "getAllowedOrigins");
function buildCorsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}
__name(buildCorsHeaders, "buildCorsHeaders");
function jsonResponse(status, body, origin) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    ...origin ? buildCorsHeaders(origin) : {}
  };
  return new Response(JSON.stringify(body), { status, headers });
}
__name(jsonResponse, "jsonResponse");
function getMoodleTokenEndpoint(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !hostname.endsWith(".ifes.edu.br") || /^\d+(?:\.\d+)*$/.test(hostname)) {
    return null;
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/login/token.php`;
  return url;
}
__name(getMoodleTokenEndpoint, "getMoodleTokenEndpoint");
async function hashMoodleUsername(username) {
  const normalized = username.trim().toLowerCase();
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalized))
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
__name(hashMoodleUsername, "hashMoodleUsername");
async function handleMoodleTokenRequest(request, origin, env, fetcher, nowMs) {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength && Number.parseInt(contentLength, 10) > MOODLE_MAX_BODY_BYTES) {
    return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
  }
  let input;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MOODLE_MAX_BODY_BYTES) {
      return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
    }
    input = parsed;
  } catch {
    return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
  }
  const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl : "";
  const username = typeof input.username === "string" ? input.username.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  const endpoint = getMoodleTokenEndpoint(baseUrl);
  if (!endpoint || !username || !password) {
    return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
  }
  if (!env.MOODLE_ATTEMPT_LIMITER) {
    return jsonResponse(503, { error: "servi\xE7o n\xE3o respondeu" }, origin);
  }
  try {
    const usernameHash = await hashMoodleUsername(username);
    const limiter = env.MOODLE_ATTEMPT_LIMITER.get(
      env.MOODLE_ATTEMPT_LIMITER.idFromName(usernameHash)
    );
    const limitResponse = await limiter.fetch(
      new Request("https://moodle-attempt-limiter/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nowMs })
      })
    );
    const limitBody = await limitResponse.json();
    if (!limitResponse.ok || typeof limitBody.allowed !== "boolean") {
      return jsonResponse(503, { error: "servi\xE7o n\xE3o respondeu" }, origin);
    }
    if (!limitBody.allowed) {
      return jsonResponse(429, { error: "limite de tentativas atingido" }, origin);
    }
    const moodleResponse = await fetcher(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        username,
        password,
        service: "moodle_mobile_app"
      }),
      redirect: "manual"
    });
    if (moodleResponse.redirected || moodleResponse.status >= 300 && moodleResponse.status < 400 || moodleResponse.url && new URL(moodleResponse.url).hostname.toLowerCase() !== endpoint.hostname.toLowerCase()) {
      return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
    }
    let moodleBody;
    try {
      moodleBody = await moodleResponse.json();
    } catch {
      return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
    }
    if (!moodleBody || typeof moodleBody !== "object" || Array.isArray(moodleBody)) {
      return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
    }
    const responseFields = moodleBody;
    if (responseFields.errorcode === "invalidlogin") {
      return jsonResponse(401, { error: "usu\xE1rio ou senha inv\xE1lidos" }, origin);
    }
    if (!moodleResponse.ok || typeof responseFields.token !== "string" || !responseFields.token) {
      return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
    }
    return jsonResponse(200, { token: responseFields.token }, origin);
  } catch {
    return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
  }
}
__name(handleMoodleTokenRequest, "handleMoodleTokenRequest");
function getMoodleRestEndpoint(baseUrl) {
  let url;
  try {
    url = new URL(baseUrl);
  } catch {
    return null;
  }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !hostname.endsWith(".ifes.edu.br") || /^\d+(?:\.\d+)*$/.test(hostname)) {
    return null;
  }
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/webservice/rest/server.php`;
  url.searchParams.set("moodlewsrestformat", "json");
  return url;
}
__name(getMoodleRestEndpoint, "getMoodleRestEndpoint");
async function handleMoodleRestRequest(request, origin, fetcher) {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength && Number.parseInt(contentLength, 10) > MOODLE_MAX_BODY_BYTES) {
    return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
  }
  let input;
  try {
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MOODLE_MAX_BODY_BYTES) {
      return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
    }
    input = parsed;
  } catch {
    return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
  }
  const baseUrl = typeof input.baseUrl === "string" ? input.baseUrl : "";
  const wstoken = typeof input.wstoken === "string" ? input.wstoken : "";
  const wsfunction = typeof input.wsfunction === "string" ? input.wsfunction : "";
  const params = input.params;
  const endpoint = getMoodleRestEndpoint(baseUrl);
  if (!endpoint || !wstoken || !/^[a-zA-Z0-9_]+$/.test(wsfunction) || !params || typeof params !== "object" || Array.isArray(params)) {
    return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
  }
  const form = new URLSearchParams({ wstoken, wsfunction });
  for (const [key, value] of Object.entries(params)) {
    if (!key || typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
      return jsonResponse(400, { error: "requisi\xE7\xE3o inv\xE1lida" }, origin);
    }
    form.set(key, String(value));
  }
  try {
    const moodleResponse = await fetcher(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      redirect: "manual"
    });
    if (moodleResponse.redirected || moodleResponse.status >= 300 && moodleResponse.status < 400 || moodleResponse.url && new URL(moodleResponse.url).origin !== endpoint.origin) {
      return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
    }
    let moodleBody;
    try {
      moodleBody = await moodleResponse.json();
    } catch {
      return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
    }
    return new Response(JSON.stringify(moodleBody), {
      status: moodleResponse.status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...buildCorsHeaders(origin)
      }
    });
  } catch {
    return jsonResponse(502, { error: "servi\xE7o n\xE3o respondeu" }, origin);
  }
}
__name(handleMoodleRestRequest, "handleMoodleRestRequest");
function validateClientPayload(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Corpo da requisi\xE7\xE3o deve ser um objeto JSON.");
  }
  const obj = raw;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOP_FIELDS.has(key)) {
      throw new Error(`Campo n\xE3o permitido: ${key}`);
    }
  }
  if (obj.calendar_action !== void 0) {
    if (!obj.calendar_action || typeof obj.calendar_action !== "object" || Array.isArray(obj.calendar_action)) {
      throw new Error('Campo "calendar_action" inv\xE1lido.');
    }
    const ca = obj.calendar_action;
    if (typeof ca.tool !== "string" || !ca.tool.trim()) {
      throw new Error('Campo "calendar_action.tool" inv\xE1lido.');
    }
    const args = ca.args && typeof ca.args === "object" && !Array.isArray(ca.args) ? ca.args : {};
    return {
      max_tokens: DEFAULT_MAX_TOKENS,
      calendar_action: { tool: ca.tool.trim(), args }
    };
  }
  if (obj.reminder_action !== void 0) {
    if (!obj.reminder_action || typeof obj.reminder_action !== "object" || Array.isArray(obj.reminder_action)) {
      throw new Error('Campo "reminder_action" inv\xE1lido.');
    }
    const ra = obj.reminder_action;
    if (typeof ra.tool !== "string" || !ra.tool.trim()) {
      throw new Error('Campo "reminder_action.tool" inv\xE1lido.');
    }
    const args = ra.args && typeof ra.args === "object" && !Array.isArray(ra.args) ? ra.args : {};
    return {
      max_tokens: DEFAULT_MAX_TOKENS,
      reminder_action: { tool: ra.tool.trim(), args }
    };
  }
  if (!Array.isArray(obj.messages) || obj.messages.length === 0) {
    throw new Error('O campo "messages" \xE9 obrigat\xF3rio e n\xE3o pode ser vazio.');
  }
  if (obj.messages.length > MAX_MESSAGES) {
    throw new Error(`N\xFAmero m\xE1ximo de mensagens excedido (m\xE1x. ${MAX_MESSAGES}).`);
  }
  for (const msg of obj.messages) {
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
      throw new Error('Mensagem inv\xE1lida na lista "messages".');
    }
    const m = msg;
    if (typeof m.role !== "string" || !ALLOWED_ROLES.has(m.role)) {
      throw new Error("Role de mensagem inv\xE1lido.");
    }
    if (typeof m.content === "string" && m.content.length > MAX_MESSAGE_CHARS) {
      throw new Error(`Conte\xFAdo da mensagem excede o limite de ${MAX_MESSAGE_CHARS} caracteres.`);
    }
  }
  const out = {
    messages: obj.messages,
    max_tokens: DEFAULT_MAX_TOKENS
  };
  if (obj.max_tokens !== void 0) {
    if (typeof obj.max_tokens !== "number" || !Number.isFinite(obj.max_tokens) || obj.max_tokens < 1) {
      throw new Error('Campo "max_tokens" inv\xE1lido.');
    }
    out.max_tokens = Math.min(MAX_TOKENS_CEILING, Math.floor(obj.max_tokens));
  }
  if (obj.temperature !== void 0) {
    if (typeof obj.temperature !== "number" || !Number.isFinite(obj.temperature) || obj.temperature < 0 || obj.temperature > 2) {
      throw new Error('Campo "temperature" deve estar entre 0 e 2.');
    }
    out.temperature = obj.temperature;
  }
  if (obj.tools !== void 0) {
    if (!Array.isArray(obj.tools) || obj.tools.length > 20) {
      throw new Error('Campo "tools" inv\xE1lido.');
    }
    out.tools = obj.tools;
  }
  if (obj.tool_choice !== void 0) {
    out.tool_choice = obj.tool_choice;
  }
  if (obj.stream !== void 0) {
    if (typeof obj.stream !== "boolean") {
      throw new Error('Campo "stream" deve ser booleano.');
    }
    out.stream = obj.stream;
  }
  return out;
}
__name(validateClientPayload, "validateClientPayload");
function isGptOssModel(model) {
  return model.toLowerCase().includes("gpt-oss");
}
__name(isGptOssModel, "isGptOssModel");
function buildGroqBody(base, model, reasoningEffortEnv) {
  const payload = {
    model,
    messages: base.messages,
    max_tokens: base.max_tokens
  };
  if (base.tools !== void 0) payload.tools = base.tools;
  if (base.tool_choice !== void 0) payload.tool_choice = base.tool_choice;
  if (base.temperature !== void 0) payload.temperature = base.temperature;
  if (base.stream !== void 0) payload.stream = base.stream;
  if (isGptOssModel(model)) {
    const rawEffort = (reasoningEffortEnv ?? DEFAULT_REASONING_EFFORT).trim().toLowerCase();
    payload.reasoning_effort = VALID_REASONING_EFFORTS.has(rawEffort) ? rawEffort : DEFAULT_REASONING_EFFORT;
  }
  return payload;
}
__name(buildGroqBody, "buildGroqBody");
async function shouldRetryWithFallback(res) {
  if (res.status === 404 || res.status >= 500) return true;
  if (res.status === 400 || res.status === 422 || res.status === 503) {
    try {
      const cloned = res.clone();
      const text = (await cloned.text()).toLowerCase();
      if (text.includes("model_not_found") || text.includes("model_decommissioned") || text.includes("model is not available") || text.includes("does not exist") || text.includes("unavailable")) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}
__name(shouldRetryWithFallback, "shouldRetryWithFallback");
function sanitizeGroqResponse(data, apiKey) {
  const rawJson = JSON.stringify(data);
  const safeJson = apiKey ? rawJson.split(apiKey).join("[REDACTED]") : rawJson;
  const cloned = JSON.parse(safeJson);
  if (Array.isArray(cloned.choices)) {
    for (const choice of cloned.choices) {
      if (choice && typeof choice === "object" && choice.message && typeof choice.message === "object") {
        delete choice.message.reasoning;
        delete choice.message.reasoning_content;
      }
    }
  }
  return cloned;
}
__name(sanitizeGroqResponse, "sanitizeGroqResponse");
var CalendarConfigError = class extends Error {
  static {
    __name(this, "CalendarConfigError");
  }
};
function hasGoogleCalendarSecrets(env) {
  return Boolean(
    env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim() && env.GOOGLE_REFRESH_TOKEN?.trim()
  );
}
__name(hasGoogleCalendarSecrets, "hasGoogleCalendarSecrets");
async function getGoogleAccessToken(env, fetcher = fetch, nowMs = Date.now(), forceRefresh = false) {
  if (!hasGoogleCalendarSecrets(env)) {
    throw new CalendarConfigError(
      "Google Calendar n\xE3o configurado no Worker (defina GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e GOOGLE_REFRESH_TOKEN)."
    );
  }
  if (!forceRefresh && googleAccessTokenCache && nowMs < googleAccessTokenCache.expiresAt) {
    return googleAccessTokenCache.accessToken;
  }
  const body = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID.trim(),
    client_secret: env.GOOGLE_CLIENT_SECRET.trim(),
    refresh_token: env.GOOGLE_REFRESH_TOKEN.trim(),
    grant_type: "refresh_token"
  });
  const res = await fetcher(GOOGLE_OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString()
  });
  if (!res.ok) {
    throw new Error(`Falha ao renovar access token do Google Calendar (HTTP ${res.status}).`);
  }
  const data = await res.json();
  if (!data?.access_token) {
    throw new Error("Resposta OAuth do Google sem access_token.");
  }
  const ttlSec = Math.max(30, (Number(data.expires_in) || 3600) - 60);
  googleAccessTokenCache = {
    accessToken: data.access_token,
    expiresAt: nowMs + ttlSec * 1e3
  };
  return data.access_token;
}
__name(getGoogleAccessToken, "getGoogleAccessToken");
function normalizeSaoPauloIso(dt) {
  const s = dt.trim();
  if (!s) throw new Error("Data/hora vazia.");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s}T09:00:00-03:00`;
  }
  const withSec = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) ? `${s}:00` : s;
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(withSec)) {
    return `${withSec}-03:00`;
  }
  return withSec;
}
__name(normalizeSaoPauloIso, "normalizeSaoPauloIso");
function addDefaultOneHourIso(inicioIso) {
  const d = new Date(inicioIso);
  if (Number.isNaN(d.getTime())) {
    throw new Error("Data/hora de in\xEDcio inv\xE1lida.");
  }
  const endMs = d.getTime() + 60 * 60 * 1e3;
  const spDate = new Date(endMs - 3 * 60 * 60 * 1e3);
  const pad = /* @__PURE__ */ __name((n) => String(n).padStart(2, "0"), "pad");
  return `${spDate.getUTCFullYear()}-${pad(spDate.getUTCMonth() + 1)}-${pad(spDate.getUTCDate())}T${pad(spDate.getUTCHours())}:${pad(spDate.getUTCMinutes())}:${pad(spDate.getUTCSeconds())}-03:00`;
}
__name(addDefaultOneHourIso, "addDefaultOneHourIso");
function mapGoogleCalendarEvent(raw) {
  return {
    id: String(raw?.id ?? ""),
    titulo: String(raw?.summary ?? "(sem t\xEDtulo)"),
    inicio: String(raw?.start?.dateTime ?? raw?.start?.date ?? ""),
    fim: String(raw?.end?.dateTime ?? raw?.end?.date ?? ""),
    local: String(raw?.location ?? ""),
    descricao: String(raw?.description ?? ""),
    htmlLink: String(raw?.htmlLink ?? "")
  };
}
__name(mapGoogleCalendarEvent, "mapGoogleCalendarEvent");
async function callGoogleCalendarApi(env, pathAndQuery, init, fetcher = fetch, nowMs = Date.now()) {
  let token = await getGoogleAccessToken(env, fetcher, nowMs, false);
  const url = `${GOOGLE_CALENDAR_EVENTS_URL}${pathAndQuery}`;
  const doFetch = /* @__PURE__ */ __name((accessToken) => fetcher(url, {
    ...init,
    headers: {
      ...init.headers ?? {},
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    }
  }), "doFetch");
  let res = await doFetch(token);
  if (res.status === 401) {
    token = await getGoogleAccessToken(env, fetcher, nowMs, true);
    res = await doFetch(token);
  }
  return res;
}
__name(callGoogleCalendarApi, "callGoogleCalendarApi");
async function criar_evento(params, env, deps = {}) {
  const titulo = String(params.titulo ?? "").trim();
  const inicioRaw = String(params.inicio ?? "").trim();
  if (!titulo || !inicioRaw) {
    throw new Error("T\xEDtulo e hor\xE1rio de in\xEDcio s\xE3o obrigat\xF3rios para criar_evento.");
  }
  const inicio = normalizeSaoPauloIso(inicioRaw);
  const fim = params.fim && String(params.fim).trim() ? normalizeSaoPauloIso(String(params.fim)) : addDefaultOneHourIso(inicio);
  const body = {
    summary: titulo,
    start: { dateTime: inicio, timeZone: CALENDAR_TIMEZONE },
    end: { dateTime: fim, timeZone: CALENDAR_TIMEZONE }
  };
  if (params.local !== void 0) body.location = String(params.local).trim();
  if (params.descricao !== void 0) body.description = String(params.descricao).trim();
  const res = await callGoogleCalendarApi(
    env,
    "",
    { method: "POST", body: JSON.stringify(body) },
    deps.fetcher,
    deps.nowMs
  );
  if (!res.ok) {
    throw new Error(`Erro ao criar evento no Google Calendar (HTTP ${res.status}).`);
  }
  const created = await res.json();
  return {
    status: "created",
    event: mapGoogleCalendarEvent(created)
  };
}
__name(criar_evento, "criar_evento");
async function listar_eventos(params, env, deps = {}) {
  const timeMin = normalizeSaoPauloIso(String(params.inicio ?? ""));
  const timeMax = normalizeSaoPauloIso(String(params.fim ?? ""));
  const qs = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: "true",
    orderBy: "startTime",
    timeZone: CALENDAR_TIMEZONE,
    maxResults: "25"
  });
  const res = await callGoogleCalendarApi(
    env,
    `?${qs.toString()}`,
    { method: "GET" },
    deps.fetcher,
    deps.nowMs
  );
  if (!res.ok) {
    throw new Error(`Erro ao listar eventos no Google Calendar (HTTP ${res.status}).`);
  }
  const data = await res.json();
  const events = Array.isArray(data?.items) ? data.items.map(mapGoogleCalendarEvent) : [];
  return {
    status: "listed",
    events
  };
}
__name(listar_eventos, "listar_eventos");
async function editar_evento(params, env, deps = {}) {
  const eventId = String(params.id ?? "").trim();
  if (!eventId) {
    throw new Error('O par\xE2metro "id" do evento \xE9 obrigat\xF3rio para editar_evento.');
  }
  const rawCampos = params.campos && typeof params.campos === "object" ? params.campos : {};
  const campos = {};
  for (const k of ["titulo", "inicio", "fim", "local", "descricao"]) {
    const val = rawCampos[k] ?? params[k];
    if (typeof val === "string" && val.trim() !== "") {
      campos[k] = val.trim();
    }
  }
  const getRes = await callGoogleCalendarApi(
    env,
    `/${encodeURIComponent(eventId)}`,
    { method: "GET" },
    deps.fetcher,
    deps.nowMs
  );
  if (!getRes.ok) {
    throw new Error(`Evento n\xE3o encontrado no Google Calendar (HTTP ${getRes.status}).`);
  }
  const currentRaw = await getRes.json();
  const currentEvent = mapGoogleCalendarEvent(currentRaw);
  const isConfirmed = params.confirmado === true || params.confirmado === "confirmado" || rawCampos.confirmado === true || rawCampos.confirmado === "confirmado";
  if (!isConfirmed) {
    const previewEvent = {
      ...currentEvent,
      titulo: campos.titulo ?? currentEvent.titulo,
      inicio: campos.inicio ? normalizeSaoPauloIso(campos.inicio) : currentEvent.inicio,
      fim: campos.fim ? normalizeSaoPauloIso(campos.fim) : currentEvent.fim,
      local: campos.local !== void 0 ? campos.local : currentEvent.local,
      descricao: campos.descricao !== void 0 ? campos.descricao : currentEvent.descricao
    };
    return {
      status: "confirmation_required",
      requiresConfirmation: true,
      action: "editar_evento",
      message: "Confirma\xE7\xE3o necess\xE1ria para editar este evento. Toque no bot\xE3o Confirmar no card do evento para aplicar.",
      event: previewEvent,
      currentEvent,
      pendingAction: {
        tool: "editar_evento",
        id: eventId,
        campos
      }
    };
  }
  const patchBody = {};
  if (campos.titulo !== void 0) patchBody.summary = campos.titulo;
  if (campos.local !== void 0) patchBody.location = campos.local;
  if (campos.descricao !== void 0) patchBody.description = campos.descricao;
  if (campos.inicio !== void 0) {
    const newStart = normalizeSaoPauloIso(campos.inicio);
    patchBody.start = { dateTime: newStart, timeZone: CALENDAR_TIMEZONE };
    if (campos.fim === void 0) {
      patchBody.end = { dateTime: addDefaultOneHourIso(newStart), timeZone: CALENDAR_TIMEZONE };
    }
  }
  if (campos.fim !== void 0) {
    patchBody.end = { dateTime: normalizeSaoPauloIso(campos.fim), timeZone: CALENDAR_TIMEZONE };
  }
  const patchRes = await callGoogleCalendarApi(
    env,
    `/${encodeURIComponent(eventId)}`,
    { method: "PATCH", body: JSON.stringify(patchBody) },
    deps.fetcher,
    deps.nowMs
  );
  if (!patchRes.ok) {
    throw new Error(`Erro ao atualizar evento no Google Calendar (HTTP ${patchRes.status}).`);
  }
  const updatedRaw = await patchRes.json();
  return {
    status: "updated",
    event: mapGoogleCalendarEvent(updatedRaw)
  };
}
__name(editar_evento, "editar_evento");
async function apagar_evento(params, env, deps = {}) {
  const eventId = String(params.id ?? "").trim();
  if (!eventId) {
    throw new Error('O par\xE2metro "id" do evento \xE9 obrigat\xF3rio para apagar_evento.');
  }
  const isConfirmed = params.confirmado === true || params.confirmado === "confirmado";
  if (!isConfirmed) {
    const getRes = await callGoogleCalendarApi(
      env,
      `/${encodeURIComponent(eventId)}`,
      { method: "GET" },
      deps.fetcher,
      deps.nowMs
    );
    if (!getRes.ok) {
      throw new Error(`Evento n\xE3o encontrado no Google Calendar (HTTP ${getRes.status}).`);
    }
    const currentRaw = await getRes.json();
    const currentEvent = mapGoogleCalendarEvent(currentRaw);
    return {
      status: "confirmation_required",
      requiresConfirmation: true,
      action: "apagar_evento",
      message: "Confirma\xE7\xE3o necess\xE1ria para apagar este evento. Toque no bot\xE3o Confirmar no card do evento para excluir.",
      event: currentEvent,
      pendingAction: {
        tool: "apagar_evento",
        id: eventId
      }
    };
  }
  const delRes = await callGoogleCalendarApi(
    env,
    `/${encodeURIComponent(eventId)}`,
    { method: "DELETE" },
    deps.fetcher,
    deps.nowMs
  );
  if (!delRes.ok && delRes.status !== 204) {
    throw new Error(`Erro ao apagar evento no Google Calendar (HTTP ${delRes.status}).`);
  }
  return {
    status: "deleted",
    id: eventId
  };
}
__name(apagar_evento, "apagar_evento");
async function executeCalendarTool(toolName, args, env, deps = {}) {
  try {
    if (toolName === "criar_evento") {
      return await criar_evento(args, env, deps);
    }
    if (toolName === "listar_eventos") {
      return await listar_eventos(args, env, deps);
    }
    if (toolName === "editar_evento") {
      return await editar_evento(args, env, deps);
    }
    if (toolName === "apagar_evento") {
      return await apagar_evento(args, env, deps);
    }
    return { error: `Ferramenta de agenda desconhecida: ${toolName}` };
  } catch (e) {
    return { error: e.message || "Erro ao acessar o Google Calendar." };
  }
}
__name(executeCalendarTool, "executeCalendarTool");
function parseMealAnalysisContent(content) {
  if (typeof content !== "string") throw new Error("resposta vazia");
  let text = content.trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) text = fence[1].trim();
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.itens)) {
    throw new Error("formato inesperado");
  }
  return { itens: parsed.itens };
}
__name(parseMealAnalysisContent, "parseMealAnalysisContent");
async function analyzeMealImage(imageDataUrl, groqApiKey, env, fetcher) {
  const model = (env.GROQ_VISION_MODEL ?? DEFAULT_VISION_MODEL).trim() || DEFAULT_VISION_MODEL;
  let res;
  try {
    res = await fetcher(GROQ_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${groqApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: MEAL_ANALYSIS_PROMPT },
              { type: "image_url", image_url: { url: imageDataUrl } }
            ]
          }
        ],
        response_format: { type: "json_object" },
        // Desativa o raciocínio/thinking para a resposta vir rápida e só com o JSON
        reasoning_effort: "none",
        temperature: 0.2,
        max_completion_tokens: 1200
      })
    });
  } catch {
    return { status: 502, body: { error: "error: falha de comunica\xE7\xE3o com o provedor de IA." } };
  }
  if (!res.ok) {
    if (res.status === 429) {
      return { status: 429, body: { error: "error: limite de uso da API de IA atingido (429). Tente novamente em instantes." } };
    }
    if (res.status === 401 || res.status === 403) {
      return { status: 502, body: { error: "error: falha de autentica\xE7\xE3o do provedor de IA." } };
    }
    return { status: 502, body: { error: `error: servi\xE7o de IA temporariamente indispon\xEDvel (${res.status}).` } };
  }
  try {
    const data = await res.json();
    const parsed = parseMealAnalysisContent(data?.choices?.[0]?.message?.content);
    return { status: 200, body: parsed };
  } catch {
    return { status: 502, body: { error: "error: a IA devolveu uma resposta inv\xE1lida. Tente outra foto." } };
  }
}
__name(analyzeMealImage, "analyzeMealImage");
function validLocalDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}
__name(validLocalDate, "validLocalDate");
function safePhotoLabel(value, maxLength) {
  if (typeof value !== "string") return "";
  const safe = value.trim().slice(0, maxLength);
  return containsFinancialIdentifier(safe) ? "" : safe;
}
__name(safePhotoLabel, "safePhotoLabel");
function containsFinancialIdentifier(value) {
  const digitCount = value.replace(/\D/g, "").length;
  if (digitCount >= 6) return true;
  return /\b(cart[aã]o|conta|ag[eê]ncia|banco|iban|swift|chave\s+pix|pix)\b/i.test(value) && digitCount > 0;
}
__name(containsFinancialIdentifier, "containsFinancialIdentifier");
function parseAssistantPhotoContent(content, nowMs) {
  if (typeof content !== "string") throw new Error("resposta vazia");
  const parsed = JSON.parse(content);
  const intent = parsed?.intent;
  if (intent === "meal") {
    const raw = parsed.meal;
    const validTypes = /* @__PURE__ */ new Set(["cafe", "almoco", "jantar", "lanche"]);
    const items = Array.isArray(raw?.items) ? raw.items.slice(0, 12).flatMap((value) => {
      if (!value || typeof value !== "object") return [];
      const item = value;
      const name = safePhotoLabel(item.name, 80);
      const qty = safePhotoLabel(item.qty, 40);
      const numbers = ["kcal", "p", "c", "g"].map((key) => Number(item[key]));
      if (!name || !qty || numbers.some((number) => !Number.isFinite(number) || number < 0 || number > 1e4)) {
        return [];
      }
      return [{ name, qty, kcal: numbers[0], p: numbers[1], c: numbers[2], g: numbers[3] }];
    }) : [];
    if (!raw || !validTypes.has(String(raw.type)) || items.length === 0) {
      return { intent: "unclear", message: "N\xE3o consegui identificar uma refei\xE7\xE3o com dados suficientes." };
    }
    return {
      intent: "meal",
      meal: {
        date: validLocalDate(raw.date) ? raw.date : formatSaoPauloDayKey(nowMs),
        type: raw.type,
        items
      }
    };
  }
  if (intent === "expense") {
    const raw = parsed.expense;
    const amountCents = Number(raw?.amountCents);
    const category = safePhotoLabel(raw?.category, 40);
    const merchant = safePhotoLabel(raw?.merchant, 120);
    if (!raw || !Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 5e8 || !category) {
      return { intent: "unclear", message: "N\xE3o consegui identificar o valor ou a categoria do gasto." };
    }
    return {
      intent: "expense",
      expense: {
        date: validLocalDate(raw.date) ? raw.date : formatSaoPauloDayKey(nowMs),
        amountCents,
        category,
        ...merchant ? { merchant } : {}
      }
    };
  }
  if (intent === "event") {
    const raw = parsed.event;
    const title = safePhotoLabel(raw?.title, 120);
    const startAt = typeof raw?.startAt === "string" ? raw.startAt.trim() : "";
    const hasOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(startAt);
    if (!raw || !title || !hasOffset || !Number.isFinite(Date.parse(startAt))) {
      return { intent: "unclear", message: "N\xE3o consegui identificar t\xEDtulo, data e hor\xE1rio do compromisso." };
    }
    const endAt = typeof raw.endAt === "string" ? raw.endAt.trim() : "";
    const safeEndAt = endAt && /(?:Z|[+-]\d{2}:\d{2})$/i.test(endAt) && Number.isFinite(Date.parse(endAt)) ? endAt : "";
    const location = safePhotoLabel(raw.location, 120);
    return {
      intent: "event",
      event: { title, startAt, ...safeEndAt ? { endAt: safeEndAt } : {}, ...location ? { location } : {} }
    };
  }
  return {
    intent: "unclear",
    message: "N\xE3o consegui identificar dados suficientes para uma proposta. Revise a foto e tente novamente."
  };
}
__name(parseAssistantPhotoContent, "parseAssistantPhotoContent");
async function analyzeAssistantPhoto(imageDataUrl, text, groqApiKey, env, fetcher, nowMs) {
  const model = (env.GROQ_VISION_MODEL ?? DEFAULT_VISION_MODEL).trim() || DEFAULT_VISION_MODEL;
  let response;
  try {
    response = await fetcher(GROQ_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${groqApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: `${ASSISTANT_PHOTO_PROMPT}

Texto opcional do usu\xE1rio: ${text || "(nenhum)"}` },
              { type: "image_url", image_url: { url: imageDataUrl } }
            ]
          }
        ],
        response_format: { type: "json_object" },
        reasoning_effort: "none",
        temperature: 0.1,
        max_completion_tokens: 1400
      })
    });
  } catch {
    return { status: 502, body: { error: "error: falha de comunica\xE7\xE3o com o provedor de IA." } };
  }
  if (!response.ok) {
    if (response.status === 429) {
      return { status: 429, body: { error: "error: limite de uso da API de IA atingido (429)." } };
    }
    if (response.status === 401 || response.status === 403) {
      return { status: 502, body: { error: "error: falha de autentica\xE7\xE3o do provedor de IA." } };
    }
    return { status: 502, body: { error: `error: servi\xE7o de IA temporariamente indispon\xEDvel (${response.status}).` } };
  }
  try {
    const data = await response.json();
    return { status: 200, body: parseAssistantPhotoContent(data?.choices?.[0]?.message?.content, nowMs) };
  } catch {
    return { status: 502, body: { error: "error: a IA devolveu uma proposta inv\xE1lida. Tente outra foto." } };
  }
}
__name(analyzeAssistantPhoto, "analyzeAssistantPhoto");
function parseSuggestionContext(value, isOwner) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error('Campo "context" inv\xE1lido.');
  }
  const raw = value;
  const timeOfDay = ["manh\xE3", "tarde", "noite"].includes(String(raw.timeOfDay)) ? raw.timeOfDay : "dia";
  const mealsLogged = Number(raw.mealsLogged);
  if (typeof raw.workoutLogged !== "boolean" || !Number.isInteger(mealsLogged) || mealsLogged < 0 || mealsLogged > 20) {
    throw new Error("Contexto de sugest\xF5es inv\xE1lido.");
  }
  const context = {
    timeOfDay,
    workoutLogged: raw.workoutLogged,
    mealsLogged
  };
  if (isOwner) {
    if (raw.deadlineInDays === null || Number.isInteger(raw.deadlineInDays)) {
      context.deadlineInDays = raw.deadlineInDays;
    }
    const expenseEntries = Number(raw.expenseEntriesThisMonth);
    if (Number.isInteger(expenseEntries) && expenseEntries >= 0 && expenseEntries <= 1e4) {
      context.expenseEntriesThisMonth = expenseEntries;
    }
  }
  return context;
}
__name(parseSuggestionContext, "parseSuggestionContext");
async function generateAssistantSuggestions(uid, context, groqApiKey, env, fetcher, nowMs) {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(new Date(nowMs)).replace(/\D/g, "")
  );
  const contextKey = JSON.stringify(context).slice(0, 500);
  let contextHash = 0;
  for (let i = 0; i < contextKey.length; i += 1) {
    contextHash = (contextHash << 5) - contextHash + contextKey.charCodeAt(i) | 0;
  }
  const cacheKey = `${uid}:${formatSaoPauloDayKey(nowMs)}:${Math.floor(hour % 24 / 4)}:${contextHash}`;
  const cached = memorySuggestionCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) return { status: 200, body: { suggestions: cached.suggestions } };
  const model = (env.GROQ_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  let response;
  try {
    response = await fetcher(GROQ_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${groqApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: `Gere exatamente 4 sugest\xF5es curtas em portugu\xEAs do Brasil para o usu\xE1rio falar no app de treino. Use somente este contexto agregado, n\xE3o pe\xE7a nem revele dados pessoais: ${JSON.stringify(context)}. Escreva como se o usu\xE1rio estivesse falando, m\xE1ximo de 40 caracteres por sugest\xE3o, sem explica\xE7\xF5es. N\xE3o invente registros. Responda somente JSON: {"suggestions":["...","...","...","..."]}.`
          }
        ],
        response_format: { type: "json_object" },
        temperature: 0.7,
        max_completion_tokens: 300
      })
    });
  } catch {
    return { status: 502, body: { error: "error: falha de comunica\xE7\xE3o com o provedor de IA." } };
  }
  if (!response.ok) {
    if (response.status === 429) return { status: 429, body: { error: "error: limite de uso da API de IA atingido (429)." } };
    return { status: 502, body: { error: `error: servi\xE7o de IA temporariamente indispon\xEDvel (${response.status}).` } };
  }
  try {
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    const parsed = typeof content === "string" ? JSON.parse(content) : null;
    const suggestions = Array.isArray(parsed?.suggestions) ? parsed.suggestions.filter((item) => typeof item === "string").map((item) => item.trim().slice(0, 100)).filter((item) => item.length > 0).slice(0, 4) : [];
    if (suggestions.length < 2) throw new Error("sugest\xF5es insuficientes");
    memorySuggestionCache.set(cacheKey, { expiresAt: nowMs + 15 * 6e4, suggestions });
    return { status: 200, body: { suggestions } };
  } catch {
    return { status: 502, body: { error: "error: a IA devolveu sugest\xF5es inv\xE1lidas." } };
  }
}
__name(generateAssistantSuggestions, "generateAssistantSuggestions");
function parseFacultyScheduleContent(content) {
  if (typeof content !== "string") throw new Error("resposta vazia");
  let text = content.trim();
  const fence = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) text = fence[1].trim();
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.aulas)) {
    throw new Error("formato inesperado");
  }
  return { aulas: parsed.aulas };
}
__name(parseFacultyScheduleContent, "parseFacultyScheduleContent");
async function analyzeFacultyScheduleImage(imageDataUrl, groqApiKey, env, fetcher) {
  const model = (env.GROQ_VISION_MODEL ?? DEFAULT_VISION_MODEL).trim() || DEFAULT_VISION_MODEL;
  let res;
  try {
    res = await fetcher(GROQ_CHAT_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${groqApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: FACULTY_SCHEDULE_ANALYSIS_PROMPT },
              { type: "image_url", image_url: { url: imageDataUrl } }
            ]
          }
        ],
        response_format: { type: "json_object" },
        reasoning_effort: "none",
        temperature: 0.1,
        max_completion_tokens: 1600
      })
    });
  } catch {
    return { status: 502, body: { error: "error: falha de comunica\xE7\xE3o com o provedor de IA." } };
  }
  if (!res.ok) {
    if (res.status === 429) {
      return { status: 429, body: { error: "error: limite de uso da API de IA atingido (429). Tente novamente em instantes." } };
    }
    if (res.status === 401 || res.status === 403) {
      return { status: 502, body: { error: "error: falha de autentica\xE7\xE3o do provedor de IA." } };
    }
    return { status: 502, body: { error: `error: servi\xE7o de IA temporariamente indispon\xEDvel (${res.status}).` } };
  }
  try {
    const data = await res.json();
    const parsed = parseFacultyScheduleContent(data?.choices?.[0]?.message?.content);
    return { status: 200, body: parsed };
  } catch {
    return { status: 502, body: { error: "error: a IA devolveu uma resposta inv\xE1lida. Tente outra foto." } };
  }
}
__name(analyzeFacultyScheduleImage, "analyzeFacultyScheduleImage");
var ALLOWED_AUDIO_EXT_RE = /\.(webm|m4a|mp4|mp3|mpeg|mpga|ogg|oga|wav|flac)$/i;
function normalizeAudioFilename(rawName, mimeType) {
  const cleanName = typeof rawName === "string" ? rawName.trim() : "";
  if (cleanName && ALLOWED_AUDIO_EXT_RE.test(cleanName)) {
    return cleanName;
  }
  const m = typeof mimeType === "string" ? mimeType.toLowerCase() : "";
  if (m.includes("mp4") || m.includes("aac") || m.includes("m4a") || m.includes("x-m4a")) {
    return "gravacao.m4a";
  }
  if (m.includes("ogg") || m.includes("opus") && !m.includes("webm")) {
    return "gravacao.ogg";
  }
  if (m.includes("wav")) {
    return "gravacao.wav";
  }
  if (m.includes("mp3") || m.includes("mpeg")) {
    return "gravacao.mp3";
  }
  return "gravacao.webm";
}
__name(normalizeAudioFilename, "normalizeAudioFilename");
async function transcribeAudioWithGroq(audioBlob, filename, groqApiKey, fetcher) {
  const upstreamForm = new FormData();
  upstreamForm.append("file", audioBlob, filename);
  upstreamForm.append("model", DEFAULT_TRANSCRIBE_MODEL);
  upstreamForm.append("language", "pt");
  upstreamForm.append("response_format", "json");
  upstreamForm.append("temperature", "0");
  let res;
  try {
    res = await fetcher(GROQ_TRANSCRIBE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${groqApiKey}`
      },
      body: upstreamForm
    });
  } catch {
    return {
      status: 502,
      body: { error: "error: falha de comunica\xE7\xE3o com o servi\xE7o de transcri\xE7\xE3o da Groq." }
    };
  }
  if (!res.ok) {
    if (res.status === 429) {
      return {
        status: 429,
        body: { error: "error: limite de transcri\xE7\xE3o da Groq atingido (429). Aguarde alguns instantes." }
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        status: 502,
        body: { error: "error: falha de autentica\xE7\xE3o na API de transcri\xE7\xE3o da Groq." }
      };
    }
    return {
      status: 502,
      body: { error: `error: falha no servi\xE7o de transcri\xE7\xE3o da Groq (HTTP ${res.status}).` }
    };
  }
  try {
    const data = await res.json();
    const text = typeof data?.text === "string" ? data.text.trim() : "";
    if (!text) {
      return {
        status: 422,
        body: { error: "error: nenhuma fala foi reconhecida no \xE1udio. Tente falar mais perto do microfone." }
      };
    }
    return { status: 200, body: { text } };
  } catch {
    return {
      status: 502,
      body: { error: "error: resposta inv\xE1lida do servi\xE7o de transcri\xE7\xE3o." }
    };
  }
}
__name(transcribeAudioWithGroq, "transcribeAudioWithGroq");
async function handleRequest(request, env, deps = {}) {
  const fetcher = deps.fetcher ?? fetch;
  const nowMs = deps.nowMs ?? Date.now();
  const origin = request.headers.get("Origin");
  const allowedOrigins = getAllowedOrigins(env);
  const originAllowed = Boolean(origin && allowedOrigins.has(origin));
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    if (!originAllowed || !origin) {
      return jsonResponse(403, { error: "error: origem n\xE3o permitida pelo CORS." });
    }
    return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
  }
  if (!originAllowed || !origin) {
    return jsonResponse(403, { error: "error: origem n\xE3o permitida pelo CORS." });
  }
  if (url.pathname.startsWith("/ceturb/")) {
    return handleCeturbProxyRequest(url, request, buildCorsHeaders(origin), { fetcher, nowMs });
  }
  if (url.pathname.startsWith("/geocontrol/")) {
    return handleGeocontrolProxyRequest(url, request, buildCorsHeaders(origin), { fetcher });
  }
  const isAnalyzeMeal = url.pathname === "/analyze-meal";
  const isAnalyzeFacultySchedule = url.pathname === "/analyze-faculty-schedule";
  const isAnalyzeAssistantPhoto = url.pathname === "/analyze-assistant-photo";
  const isSuggestions = url.pathname === "/suggestions";
  const isTranscribe = url.pathname === "/transcribe";
  const isIfesStatus = url.pathname === "/ifes/status";
  const isPushTest = url.pathname === "/push-test";
  const isMoodleToken = url.pathname === "/moodle/token";
  const isMoodleRest = url.pathname === "/moodle/rest";
  if (url.pathname !== "/chat" && !isAnalyzeMeal && !isAnalyzeFacultySchedule && !isAnalyzeAssistantPhoto && !isSuggestions && !isTranscribe && !isIfesStatus && !isPushTest && !isMoodleToken && !isMoodleRest) {
    return jsonResponse(404, { error: "error: rota n\xE3o encontrada." }, origin);
  }
  if (isIfesStatus) {
    if (request.method !== "GET") {
      return jsonResponse(405, { error: "error: m\xE9todo n\xE3o permitido (use GET)." }, origin);
    }
  } else if (request.method !== "POST") {
    return jsonResponse(405, { error: "error: m\xE9todo n\xE3o permitido (use POST)." }, origin);
  }
  const authHeader = request.headers.get("Authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
  if (!match) {
    return jsonResponse(401, { error: "error: token de autentica\xE7\xE3o ausente." }, origin);
  }
  const userIdToken = match[1];
  const projectId = (env.FIREBASE_PROJECT_ID ?? "meu-treino-2007").trim() || "meu-treino-2007";
  let jwtPayload;
  try {
    jwtPayload = await verifyFirebaseIdToken(userIdToken, projectId, fetcher, nowMs);
  } catch {
    return jsonResponse(401, { error: "error: token de autentica\xE7\xE3o inv\xE1lido ou expirado." }, origin);
  }
  if (!isUidAllowed(jwtPayload.sub, env)) {
    return jsonResponse(403, { error: "error: usu\xE1rio n\xE3o autorizado para este assistente." }, origin);
  }
  const withinLimit = await checkRateLimit(jwtPayload.sub, env, nowMs);
  if (!withinLimit) {
    return jsonResponse(
      429,
      { error: "error: limite de requisi\xE7\xF5es por minuto atingido. Aguarde um instante." },
      origin
    );
  }
  if (isMoodleToken) {
    return handleMoodleTokenRequest(request, origin, env, fetcher, nowMs);
  }
  if (isMoodleRest) {
    return handleMoodleRestRequest(request, origin, fetcher);
  }
  if (isIfesStatus) {
    try {
      const report = await getIfesStatusReport(env, { fetcher, nowMs });
      return jsonResponse(200, report, origin);
    } catch (e) {
      return jsonResponse(503, { error: `error: ${e.message}` }, origin);
    }
  }
  if (isPushTest) {
    try {
      const result = await sendTestPushToUserTokens(jwtPayload.sub, env, { fetcher, nowMs });
      return jsonResponse(200, result, origin);
    } catch (e) {
      return jsonResponse(503, { error: `error: ${e.message}` }, origin);
    }
  }
  if (isTranscribe) {
    const contentLengthHeader = request.headers.get("Content-Length");
    if (contentLengthHeader && Number.parseInt(contentLengthHeader, 10) > MAX_AUDIO_BODY_BYTES) {
      return jsonResponse(413, { error: "error: arquivo de \xE1udio excede o limite de 10 MB." }, origin);
    }
    const contentType = request.headers.get("Content-Type") ?? "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      return jsonResponse(
        400,
        { error: 'error: envie o \xE1udio em multipart/form-data com o campo "file".' },
        origin
      );
    }
    let formData;
    try {
      formData = await request.formData();
    } catch {
      return jsonResponse(400, { error: "error: falha ao ler multipart/form-data do \xE1udio." }, origin);
    }
    const fileEntry = formData.get("file");
    if (!fileEntry || typeof fileEntry === "string" || typeof fileEntry.arrayBuffer !== "function") {
      return jsonResponse(400, { error: 'error: campo "file" ausente ou inv\xE1lido no envio de \xE1udio.' }, origin);
    }
    const audioBlob = fileEntry;
    if (audioBlob.size < MIN_AUDIO_FILE_BYTES) {
      return jsonResponse(
        400,
        { error: "error: \xE1udio vazio ou muito curto. Grave por pelo menos 1 segundo." },
        origin
      );
    }
    if (audioBlob.size > MAX_AUDIO_BODY_BYTES) {
      return jsonResponse(413, { error: "error: arquivo de \xE1udio excede o limite de 10 MB." }, origin);
    }
    let groqKey;
    try {
      groqKey = resolveGroqApiKey(env);
    } catch {
      return jsonResponse(503, { error: "chave do assistente n\xE3o configurada" }, origin);
    }
    const quota = await checkAndConsumeDailyQuota(jwtPayload.sub, "msg", env, { fetcher, nowMs });
    if (!quota.allowed) {
      return jsonResponse(
        429,
        {
          error: `error: limite di\xE1rio de mensagens atingido (${quota.limit}/dia). Tente novamente amanh\xE3.`
        },
        origin
      );
    }
    const rawName = typeof audioBlob.name === "string" ? audioBlob.name : void 0;
    const filename = normalizeAudioFilename(rawName, audioBlob.type);
    const out = await transcribeAudioWithGroq(audioBlob, filename, groqKey, fetcher);
    return jsonResponse(out.status, out.body, origin);
  }
  const isPhotoAnalysis = isAnalyzeMeal || isAnalyzeFacultySchedule || isAnalyzeAssistantPhoto;
  const maxBodyBytes = isPhotoAnalysis ? MAX_IMAGE_BODY_BYTES : MAX_BODY_BYTES;
  const tooLargeMsg = isPhotoAnalysis ? "error: foto muito grande." : "error: corpo da requisi\xE7\xE3o excede 64 KB.";
  const contentLength = request.headers.get("Content-Length");
  if (contentLength && Number.parseInt(contentLength, 10) > maxBodyBytes) {
    return jsonResponse(413, { error: tooLargeMsg }, origin);
  }
  const rawBuffer = await request.arrayBuffer();
  if (rawBuffer.byteLength > maxBodyBytes) {
    return jsonResponse(413, { error: tooLargeMsg }, origin);
  }
  let parsedBody;
  try {
    const text = new TextDecoder().decode(rawBuffer);
    parsedBody = JSON.parse(text);
  } catch {
    return jsonResponse(400, { error: "error: JSON inv\xE1lido no corpo da requisi\xE7\xE3o." }, origin);
  }
  if (isAnalyzeAssistantPhoto) {
    const body = parsedBody;
    const image = body && typeof body === "object" && !Array.isArray(body) ? body.image : void 0;
    const text = body && typeof body === "object" && !Array.isArray(body) ? body.text ?? "" : "";
    const extra = body && typeof body === "object" ? Object.keys(body).filter((key) => key !== "image" && key !== "text") : [];
    if (typeof image !== "string" || !MEAL_IMAGE_DATA_URL_RE.test(image) || typeof text !== "string" || text.length > 500 || containsFinancialIdentifier(text) || extra.length > 0) {
      return jsonResponse(
        400,
        { error: "error: foto ou texto inv\xE1lido; n\xE3o envie n\xFAmeros de cart\xE3o, CPF ou dados banc\xE1rios." },
        origin
      );
    }
    let visionKey;
    try {
      visionKey = resolveGroqApiKey(env);
    } catch {
      return jsonResponse(503, { error: "chave do assistente n\xE3o configurada" }, origin);
    }
    const photoQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, "photo", env, { fetcher, nowMs });
    if (!photoQuota.allowed) {
      return jsonResponse(
        429,
        { error: `error: limite di\xE1rio de fotos atingido (${photoQuota.limit}/dia). Tente novamente amanh\xE3.` },
        origin
      );
    }
    const out = await analyzeAssistantPhoto(image, text.trim(), visionKey, env, fetcher, nowMs);
    if (out.status === 200 && !isOwnerUid(jwtPayload.sub, env) && (out.body.intent === "expense" || out.body.intent === "event")) {
      return jsonResponse(
        403,
        { error: "error: propostas de Gastos e Agenda est\xE3o dispon\xEDveis apenas para o propriet\xE1rio." },
        origin
      );
    }
    return jsonResponse(out.status, out.body, origin);
  }
  if (isSuggestions) {
    const body = parsedBody;
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "context")) {
      return jsonResponse(400, { error: 'error: envie somente o campo "context".' }, origin);
    }
    let context;
    try {
      context = parseSuggestionContext(body.context, isOwnerUid(jwtPayload.sub, env));
    } catch (error) {
      return jsonResponse(400, { error: `error: ${error.message}` }, origin);
    }
    let groqApiKey2;
    try {
      groqApiKey2 = resolveGroqApiKey(env);
    } catch {
      return jsonResponse(503, { error: "chave do assistente n\xE3o configurada" }, origin);
    }
    const out = await generateAssistantSuggestions(jwtPayload.sub, context, groqApiKey2, env, fetcher, nowMs);
    return jsonResponse(out.status, out.body, origin);
  }
  if (isAnalyzeMeal) {
    const b = parsedBody;
    const image = b && typeof b === "object" && !Array.isArray(b) ? b.image : void 0;
    const extra = b && typeof b === "object" ? Object.keys(b).filter((k) => k !== "image") : [];
    if (typeof image !== "string" || !MEAL_IMAGE_DATA_URL_RE.test(image) || extra.length > 0) {
      return jsonResponse(400, { error: 'error: envie { "image": "data:image/jpeg;base64,..." }.' }, origin);
    }
    let visionKey;
    try {
      visionKey = resolveGroqApiKey(env);
    } catch {
      return jsonResponse(503, { error: "chave do assistente n\xE3o configurada" }, origin);
    }
    const photoQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, "photo", env, {
      fetcher,
      nowMs
    });
    if (!photoQuota.allowed) {
      return jsonResponse(
        429,
        {
          error: `error: limite di\xE1rio de fotos do prato atingido (${photoQuota.limit}/dia). Tente novamente amanh\xE3.`
        },
        origin
      );
    }
    const out = await analyzeMealImage(image, visionKey, env, fetcher);
    return jsonResponse(out.status, out.body, origin);
  }
  if (isAnalyzeFacultySchedule) {
    const b = parsedBody;
    const image = b && typeof b === "object" && !Array.isArray(b) ? b.image : void 0;
    const extra = b && typeof b === "object" ? Object.keys(b).filter((k) => k !== "image") : [];
    if (typeof image !== "string" || !MEAL_IMAGE_DATA_URL_RE.test(image) || extra.length > 0) {
      return jsonResponse(400, { error: 'error: envie { "image": "data:image/jpeg;base64,..." }.' }, origin);
    }
    let visionKey;
    try {
      visionKey = resolveGroqApiKey(env);
    } catch {
      return jsonResponse(503, { error: "chave do assistente n\xE3o configurada" }, origin);
    }
    const photoQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, "photo", env, {
      fetcher,
      nowMs
    });
    if (!photoQuota.allowed) {
      return jsonResponse(
        429,
        {
          error: `error: limite di\xE1rio de fotos atingido (${photoQuota.limit}/dia). Tente novamente amanh\xE3.`
        },
        origin
      );
    }
    const out = await analyzeFacultyScheduleImage(image, visionKey, env, fetcher);
    return jsonResponse(out.status, out.body, origin);
  }
  let validatedFields;
  try {
    validatedFields = validateClientPayload(parsedBody);
  } catch (e) {
    return jsonResponse(400, { error: `error: ${e.message}` }, origin);
  }
  const userIsOwner = isOwnerUid(jwtPayload.sub, env);
  if (validatedFields.calendar_action) {
    if (!userIsOwner) {
      return jsonResponse(
        403,
        { error: "error: as ferramentas do Google Calendar s\xE3o restritas ao propriet\xE1rio." },
        origin
      );
    }
    const calResult = await executeCalendarTool(
      validatedFields.calendar_action.tool,
      validatedFields.calendar_action.args,
      env,
      { fetcher, nowMs }
    );
    return jsonResponse(200, calResult, origin);
  }
  if (validatedFields.reminder_action) {
    const remResult = await executePushReminderTool(
      validatedFields.reminder_action.tool,
      validatedFields.reminder_action.args,
      jwtPayload.sub,
      env,
      { fetcher, nowMs, userIdToken }
    );
    return jsonResponse(200, remResult, origin);
  }
  if (!userIsOwner && Array.isArray(validatedFields.tools)) {
    validatedFields.tools = validatedFields.tools.filter((t) => {
      const fnName = typeof t?.function?.name === "string" ? t.function.name : "";
      return !CALENDAR_TOOL_NAMES.has(fnName) && !OWNER_ONLY_TOOL_NAMES.has(fnName);
    });
  }
  let groqApiKey;
  try {
    groqApiKey = resolveGroqApiKey(env);
  } catch {
    return jsonResponse(503, { error: "chave do assistente n\xE3o configurada" }, origin);
  }
  const msgQuota = await checkAndConsumeDailyQuota(jwtPayload.sub, "msg", env, { fetcher, nowMs });
  if (!msgQuota.allowed) {
    return jsonResponse(
      429,
      {
        error: `error: limite di\xE1rio de mensagens atingido (${msgQuota.limit}/dia). Tente novamente amanh\xE3.`
      },
      origin
    );
  }
  const primaryModel = (env.GROQ_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL;
  const fallbackModel = (env.GROQ_FALLBACK_MODEL ?? DEFAULT_FALLBACK_MODEL).trim() || DEFAULT_FALLBACK_MODEL;
  const callGroq = /* @__PURE__ */ __name((model) => fetcher(GROQ_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${groqApiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(buildGroqBody(validatedFields, model, env.GROQ_REASONING_EFFORT))
  }), "callGroq");
  try {
    let upstreamRes = await callGroq(primaryModel);
    if (!upstreamRes.ok && fallbackModel && fallbackModel !== primaryModel && await shouldRetryWithFallback(upstreamRes)) {
      upstreamRes = await callGroq(fallbackModel);
    }
    if (!upstreamRes.ok) {
      if (upstreamRes.status === 401 || upstreamRes.status === 403) {
        return jsonResponse(
          502,
          { error: "error: falha de autentica\xE7\xE3o do provedor de IA." },
          origin
        );
      }
      if (upstreamRes.status === 429) {
        return jsonResponse(
          429,
          { error: "error: limite de uso da API de IA atingido (429). Tente novamente em instantes." },
          origin
        );
      }
      return jsonResponse(
        502,
        { error: `error: servi\xE7o de IA temporariamente indispon\xEDvel (${upstreamRes.status}).` },
        origin
      );
    }
    const data = await upstreamRes.json();
    return jsonResponse(200, sanitizeGroqResponse(data, groqApiKey), origin);
  } catch {
    return jsonResponse(502, { error: "error: falha de comunica\xE7\xE3o com o provedor de IA." }, origin);
  }
}
__name(handleRequest, "handleRequest");
var index_default = {
  async fetch(request, env) {
    return handleRequest(request, env);
  },
  async scheduled(event, env, ctx) {
    const scheduledMs = event && typeof event === "object" && typeof event.scheduledTime === "number" ? event.scheduledTime : Date.now();
    const shouldRunIfes = new Date(scheduledMs).getUTCMinutes() % 20 === 0;
    const task = (async () => {
      await processDuePushReminders(env, { nowMs: scheduledMs }).catch((err) => {
        console.error("[push-reminders-cron] erro n\xE3o tratado:", err);
      });
      if (shouldRunIfes) {
        await runIfesCron(env, { nowMs: scheduledMs }).catch((err) => {
          console.error("[ifes-cron] erro n\xE3o tratado:", err);
        });
      }
    })();
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(task);
    } else {
      await task;
    }
  }
};
export {
  CALENDAR_TIMEZONE,
  CalendarConfigError,
  DEFAULT_FALLBACK_MODEL,
  DEFAULT_MAX_TOKENS,
  DEFAULT_MODEL,
  DEFAULT_OWNER_UID,
  DEFAULT_REASONING_EFFORT,
  DEFAULT_TRANSCRIBE_MODEL,
  DEFAULT_VISION_MODEL,
  FIRESTORE_KEY_CACHE_TTL_MS,
  GOOGLE_CALENDAR_EVENTS_URL,
  GOOGLE_JWKS_URL,
  GOOGLE_OAUTH_TOKEN_URL,
  GROQ_CHAT_URL,
  GROQ_TRANSCRIBE_URL,
  MAX_AUDIO_BODY_BYTES,
  MAX_BODY_BYTES,
  MAX_IMAGE_BODY_BYTES,
  MAX_MESSAGES,
  MAX_MESSAGE_CHARS,
  MAX_TOKENS_CEILING,
  MIN_AUDIO_FILE_BYTES,
  MoodleAttemptLimiter,
  OWNER_DAILY_MSG_LIMIT,
  OWNER_DAILY_PHOTO_LIMIT,
  SECONDARY_DAILY_MSG_LIMIT,
  SECONDARY_DAILY_PHOTO_LIMIT,
  apagar_evento,
  buildFirestoreQuotaDocUrl,
  buildFirestoreUserDocUrl,
  checkAndConsumeDailyQuota,
  criar_evento,
  index_default as default,
  editar_evento,
  executeCalendarTool,
  formatSaoPauloDayKey,
  getDailyQuotaLimit,
  getGoogleAccessToken,
  handleRequest,
  isOwnerUid,
  isUidAllowed,
  isValidGroqApiKey,
  listar_eventos,
  normalizeAudioFilename,
  parseFacultyScheduleContent,
  parseMealAnalysisContent,
  resetWorkerCachesForTest,
  verifyFirebaseIdToken
};
//# sourceMappingURL=index.js.map
