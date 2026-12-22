/**
 * 淘宝 App Cookie 自动捕获 — Egern 原生脚本（ES Module）
 *
 * 入口格式: export default async function(ctx)   ← Egern 唯一支持的脚本格式
 * 文档: https://egernapp.com/zh-CN/docs/javascript-api
 *       https://egernapp.com/zh-CN/docs/configuration/scriptings
 *
 * 脚本类型: http_request
 * 触发接口: https://atoken.m.taobao.com/v2/getcvalue
 *          https://atoken.m.taobao.com/api/updateZdata
 *
 * 功能:
 *  - 从请求头 Cookie 中提取 cookie2 / unb(munb) / 昵称
 *  - 本地持久化（ctx.storage）：TB_COOKIE、TAOBAO_COOKIE、TB_UNB、TB_NICK、TB_COOKIE_TIME、多账号表
 *  - ctx.notify 横幅通知（点击跳转手机淘宝）
 *  - 可选：青龙 OpenAPI 直连新增 / 更新 / 启用环境变量
 *  - 可选：旧式 SyncUrl 同步服务 POST
 *
 * 所有配置来自模块 env（ctx.env），键名见 DEFAULTS。
 * 注意: 不返回任何值 = 请求原样透传。
 */

const DEFAULTS = {
    Switch: "true",
    Notify: "true",
    MuteDuplicate: "false",
    ShowTimeInNotify: "false",
    Debug: "true",
    EnvKey: "TB_COOKIE",
    SyncUrl: "",
    ql_url: "",
    ql_client_id: "",
    ql_client_secret: "",
    ql_env_name: "TB_COOKIE"
};

function formatTime(date) {
    const d = date || new Date();
    const pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " +
        pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
}

function toBool(v, fallback) {
    if (v === undefined || v === null || v === "") return !!fallback;
    if (typeof v === "boolean") return v;
    const s = String(v).trim().toLowerCase();
    if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
    if (s === "false" || s === "0" || s === "no" || s === "off") return false;
    return !!fallback;
}

function parseCookies(cookieHeader) {
    const cookies = {};
    String(cookieHeader || "").split(";").forEach(function (part) {
        const idx = part.indexOf("=");
        if (idx > 0) {
            const k = part.substring(0, idx).trim();
            const v = part.substring(idx + 1).trim();
            if (k) cookies[k] = v;
        }
    });
    return cookies;
}

function mask(str, prefixLen, suffixLen) {
    const s = String(str || "");
    if (s.length <= prefixLen + suffixLen) return s ? s.substring(0, 2) + "***" : "";
    return s.substring(0, prefixLen) + "***" + s.substring(s.length - suffixLen);
}

function textOf(resp) {
    if (!resp) return Promise.resolve("");
    if (typeof resp.text === "function") return resp.text();
    if (typeof resp.body === "string") return Promise.resolve(resp.body);
    if (typeof resp.body === "object" && resp.body !== null) return Promise.resolve(JSON.stringify(resp.body));
    return Promise.resolve("");
}

async function parseJson(resp) {
    let txt = "";
    try { txt = await textOf(resp); } catch (e) { txt = ""; }
    if (!txt) return {};
    try { return JSON.parse(txt); } catch (e) { return { _raw: txt }; }
}

// ============================================================================
// 青龙 OpenAPI 同步（ctx.http）
// ============================================================================
async function qlAuthToken(ctx, qlUrl, clientId, clientSecret) {
    const url = qlUrl + "/open/auth/token?client_id=" + encodeURIComponent(clientId) +
        "&client_secret=" + encodeURIComponent(clientSecret);
    const resp = await ctx.http.get(url, {
        headers: { "Accept": "application/json" },
        timeout: 10000
    });
    const data = await parseJson(resp);
    if (resp.status < 200 || resp.status >= 300) {
        throw new Error("Token 接口 HTTP " + resp.status + " " + JSON.stringify(data).substring(0, 200));
    }
    if (data && data.code === 200 && data.data && data.data.token) return data.data.token;
    throw new Error("获取青龙 Token 失败: " + (data.message || JSON.stringify(data)).substring(0, 200));
}

async function qlGetEnvs(ctx, qlUrl, token, envName) {
    const url = qlUrl + "/open/envs?searchValue=" + encodeURIComponent(envName);
    const resp = await ctx.http.get(url, {
        headers: { "Authorization": "Bearer " + token, "Accept": "application/json" },
        timeout: 10000
    });
    const data = await parseJson(resp);
    if (data && data.code === 200 && Array.isArray(data.data)) return data.data;
    throw new Error("查询青龙环境变量失败: " + (data.message || JSON.stringify(data)).substring(0, 200));
}

async function qlSyncEnv(ctx, qlUrl, token, envName, newValue, unb) {
    const envs = await qlGetEnvs(ctx, qlUrl, token, envName);
    const targetEnvs = envs.filter(function (e) { return e.name === envName; });

    let matchedEnv = null;
    if (unb) {
        matchedEnv = targetEnvs.find(function (e) {
            const val = e.value || "";
            const rem = e.remarks || "";
            return val.indexOf("unb=" + unb) !== -1 || val.indexOf("munb=" + unb) !== -1 || rem.indexOf(unb) !== -1;
        }) || null;
    }
    if (!matchedEnv && targetEnvs.length === 1) matchedEnv = targetEnvs[0];

    const remarkText = unb ? "淘宝_" + unb : "淘宝账号凭据";
    const headers = {
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json;charset=UTF-8"
    };

    if (matchedEnv) {
        let finalValue = newValue;
        const currentVal = matchedEnv.value || "";
        // 单变量多账号（换行分隔）时只替换对应行
        if (currentVal.indexOf("\n") !== -1) {
            const lines = currentVal.split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
            let replaced = false;
            const updated = lines.map(function (line) {
                if (unb && (line.indexOf("unb=" + unb) !== -1 || line.indexOf("munb=" + unb) !== -1)) {
                    replaced = true;
                    return newValue;
                }
                return line;
            });
            if (!replaced) updated.push(newValue);
            finalValue = updated.join("\n");
        }

        const resp = await ctx.http.put(qlUrl + "/open/envs", {
            headers: headers,
            body: {
                id: matchedEnv.id,
                name: matchedEnv.name,
                value: finalValue,
                remarks: matchedEnv.remarks || remarkText
            },
            timeout: 10000
        });
        const resJson = await parseJson(resp);
        if (!resJson || resJson.code !== 200) {
            throw new Error("更新环境变量失败: " + ((resJson && resJson.message) || "HTTP " + resp.status));
        }

        if (matchedEnv.status === 1) {
            const enResp = await ctx.http.put(qlUrl + "/open/envs/enable", {
                headers: headers,
                body: [matchedEnv.id],
                timeout: 10000
            });
            const enJson = await parseJson(enResp);
            if (!enJson || enJson.code !== 200) {
                throw new Error("启用环境变量失败: " + ((enJson && enJson.message) || "HTTP " + enResp.status));
            }
        }
        return { action: "更新", id: matchedEnv.id, enabled: matchedEnv.status === 1 };
    }

    const resp = await ctx.http.post(qlUrl + "/open/envs", {
        headers: headers,
        body: [{
            name: envName,
            value: newValue,
            remarks: remarkText
        }],
        timeout: 10000
    });
    const resJson = await parseJson(resp);
    if (!resJson || resJson.code !== 200) {
        throw new Error("新建环境变量失败: " + ((resJson && resJson.message) || "HTTP " + resp.status));
    }
    const newId = resJson.data && resJson.data[0] ? resJson.data[0].id : "";
    return { action: "新增", id: newId, enabled: false };
}

// ============================================================================
// 主入口（Egern 唯一入口形态）
// ============================================================================
export default async function (ctx) {
    try {
        const request = ctx && ctx.request;
        const env = (ctx && ctx.env) || {};

        // 读取 env 配置
        const cfg = {};
        Object.keys(DEFAULTS).forEach(function (k) {
            const v = env[k];
            cfg[k] = (v === undefined || v === null || v === "") ? DEFAULTS[k] : v;
        });

        const Settings = {
            Switch: toBool(cfg.Switch, true),
            Notify: toBool(cfg.Notify, true),
            MuteDuplicate: toBool(cfg.MuteDuplicate, false),
            ShowTimeInNotify: toBool(cfg.ShowTimeInNotify, false),
            Debug: toBool(cfg.Debug, true),
            EnvKey: String(cfg.EnvKey || "TB_COOKIE").trim() || "TB_COOKIE",
            SyncUrl: String(cfg.SyncUrl || "").trim(),
            ql_url: String(cfg.ql_url || "").trim().replace(/\/+$/, ""),
            ql_client_id: String(cfg.ql_client_id || "").trim(),
            ql_client_secret: String(cfg.ql_client_secret || "").trim(),
            ql_env_name: String(cfg.ql_env_name || cfg.EnvKey || "TB_COOKIE").trim() || "TB_COOKIE"
        };

        // 启动日志：只要 Egern 正常执行脚本，这一行一定出现
        console.log("[淘宝Cookie] 脚本启动 类型=http_request url=" + ((request && request.url) || "(无 request)") +
            " envKeys=" + Object.keys(env).join(","));

        if (!request) {
            console.log("[淘宝Cookie] 无 ctx.request（非 http_request 脚本上下文），透传");
            return;
        }

        if (!Settings.Switch) {
            console.log("[淘宝Cookie] 捕获已关闭 (Switch=false)，透传");
            return;
        }

        // 读取请求头 Cookie（Headers 对象：get 大小写无关）
        let cookieHeader = "";
        try {
            if (request.headers && typeof request.headers.get === "function") {
                cookieHeader = request.headers.get("cookie") || "";
                if (cookieHeader && typeof request.headers.getAll === "function") {
                    const all = request.headers.getAll("cookie");
                    if (Array.isArray(all) && all.length > 1) cookieHeader = all.join("; ");
                }
            } else if (request.headers) {
                cookieHeader = request.headers["Cookie"] || request.headers["cookie"] || "";
            }
        } catch (e) {
            console.log("[淘宝Cookie] 读取请求头异常: " + (e && e.message ? e.message : e));
        }

        if (!cookieHeader) {
            console.log("[淘宝Cookie] 请求头无 Cookie，透传");
            return;
        }

        // 必须含 cookie2 + unb/munb
        if (cookieHeader.indexOf("cookie2") === -1 ||
            (cookieHeader.indexOf("unb") === -1 && cookieHeader.indexOf("munb") === -1)) {
            console.log("[淘宝Cookie] Cookie 缺少 cookie2 或 unb/munb，透传 (长度=" + cookieHeader.length + ")");
            return;
        }

        const cookies = parseCookies(cookieHeader);
        const unb = cookies["unb"] || cookies["munb"] || "";
        const cookie2 = cookies["cookie2"] || "";
        let nick = cookies["tracknick"] || cookies["_w_tb_nick"] || unb;
        try { nick = decodeURIComponent(nick); } catch (e) { /* 保留原值 */ }

        if (!cookie2 || !unb) {
            console.log("[淘宝Cookie] Cookie 解析不全 cookie2=" + !!cookie2 + " unb=" + !!unb + "，透传");
            return;
        }

        const envKey = Settings.EnvKey;
        const nowStr = formatTime(new Date());
        const isoNow = new Date().toISOString();

        // 多账号表 & 上次写入值
        let accounts = {};
        try {
            accounts = ctx.storage.getJSON("Taobao.Accounts") || {};
            if (typeof accounts !== "object" || Array.isArray(accounts)) accounts = {};
        } catch (e) { accounts = {}; }

        const prevEnvCookie = ctx.storage.get(envKey) || ctx.storage.get("TB_COOKIE") || "";
        const isSameSession = !!prevEnvCookie && prevEnvCookie.indexOf(cookie2) !== -1;

        if (Settings.MuteDuplicate && isSameSession) {
            console.log("[淘宝Cookie] 账号 " + nick + " (" + mask(unb, 4, 4) + ") 凭据未变动，静默通过");
            return;
        }

        // 持久化
        accounts[unb] = { unb: unb, nick: nick, cookie2: cookie2, cookie: cookieHeader, updatedAt: isoNow };
        ctx.storage.setJSON("Taobao.Accounts", accounts);
        ctx.storage.set("Taobao.Cookie_" + unb, cookieHeader);
        ctx.storage.setJSON("Taobao.Account", accounts[unb]);

        ctx.storage.set(envKey, cookieHeader);
        ctx.storage.set("TB_COOKIE", cookieHeader);
        ctx.storage.set("TAOBAO_COOKIE", cookieHeader);
        ctx.storage.set("TB_UNB", unb);
        ctx.storage.set("TB_NICK", nick);
        ctx.storage.set("TB_COOKIE_TIME", isoNow);

        console.log([
            "[淘宝Cookie] 捕获成功",
            "----------------------------------------",
            "账号昵称: " + nick,
            "账号标识: " + mask(unb, 4, 4) + " (unb)",
            "Cookie2 : " + mask(cookie2, 6, 6),
            "环境变量: " + envKey + " " + (isSameSession ? "(已更新)" : "(新增)"),
            "更新时间: " + nowStr,
            "----------------------------------------"
        ].join("\n"));

        // 远程同步：优先青龙 OpenAPI，其次 SyncUrl
        let syncStatus = "未配置 (仅保存至手机本地)";
        let syncFailed = false;

        if (Settings.ql_url && Settings.ql_client_id && Settings.ql_client_secret) {
            console.log("[淘宝Cookie] 青龙同步: 获取 Token...");
            try {
                const token = await qlAuthToken(ctx, Settings.ql_url, Settings.ql_client_id, Settings.ql_client_secret);
                console.log("[淘宝Cookie] 青龙同步: 写入环境变量 " + Settings.ql_env_name + "...");
                const result = await qlSyncEnv(ctx, Settings.ql_url, token, Settings.ql_env_name, cookieHeader, unb);
                syncStatus = result.action + "青龙环境变量 " + Settings.ql_env_name + " (ID: " + result.id + ")" +
                    (result.enabled ? "，并已自动启用" : "");
                console.log("[淘宝Cookie] 青龙同步成功: " + syncStatus);
            } catch (err) {
                syncFailed = true;
                const errMsg = (err && err.message) ? err.message : String(err);
                syncStatus = "青龙同步失败: " + errMsg;
                console.log("[淘宝Cookie] 青龙同步失败: " + errMsg);
            }
        } else if (/^https?:\/\//i.test(Settings.SyncUrl)) {
            try {
                const resp = await ctx.http.post(Settings.SyncUrl, {
                    headers: { "Content-Type": "application/json" },
                    body: {
                        unb: unb,
                        nick: nick,
                        cookie2: cookie2,
                        cookie: cookieHeader,
                        source: "Egern",
                        updatedAt: isoNow
                    },
                    timeout: 10000
                });
                if (resp.status >= 200 && resp.status < 300) {
                    syncStatus = "已同步至 " + Settings.SyncUrl + " (HTTP " + resp.status + ")";
                    console.log("[淘宝Cookie] 同步服务成功: " + syncStatus);
                } else {
                    throw new Error("HTTP " + resp.status);
                }
            } catch (err) {
                syncFailed = true;
                const errMsg = (err && err.message) ? err.message : String(err);
                syncStatus = "同步服务失败: " + errMsg;
                console.log("[淘宝Cookie] 同步服务失败: " + errMsg);
            }
        } else if (Settings.Debug) {
            console.log("[淘宝Cookie] 未配置青龙 OpenAPI / SyncUrl，仅保存本地");
        }

        // 通知
        if (Settings.Notify) {
            const statusText = !isSameSession ? "✨ 凭据已刷新" : "🔄 凭据已写入";
            let body = "环境变量: " + envKey + " (" + statusText + ")\ncookie2: " + cookie2.substring(0, 10) +
                "...\n远程同步: " + syncStatus;
            if (Settings.ShowTimeInNotify) body += "\n更新时间: " + nowStr;

            if (syncFailed) {
                ctx.notify({
                    title: "淘宝 Cookie 同步失败",
                    subtitle: "❌ 远程同步异常",
                    body: "账号: " + nick + " (" + unb + ")\n原因: " + syncStatus,
                    action: { type: "openUrl", url: "tbopen://m.taobao.com" }
                });
            } else {
                ctx.notify({
                    title: "淘宝 Cookie 捕获成功",
                    subtitle: nick + " (ID: " + unb + ")",
                    body: body,
                    action: { type: "openUrl", url: "tbopen://m.taobao.com" }
                });
            }
            console.log("[淘宝Cookie] 通知已发送");
        }

        // 不返回值 → 请求原样透传
    } catch (err) {
        // 任何异常都只记日志，绝不阻塞淘宝请求
        const msg = (err && err.stack) ? err.stack : String(err);
        console.log("[淘宝Cookie] 脚本异常(已透传请求): " + msg);
    }
}
