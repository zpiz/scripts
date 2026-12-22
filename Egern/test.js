/**
 * 淘宝 App Cookie 自动捕获（Egern / Loon / Surge / QuanX 通用 Env 写法）
 *
 * 写法参考 Sliverkiss/fxsh.js 的 Env 风格：
 *  - 入口为传统脚本（不使用 export default），顶层创建 `const $ = new Env(...)`
 *  - 平台识别把 Egern 放在 Node.js 判断之前（Egern 可能暴露 module.exports，顺序不对会被误判为 Node）
 *  - 存储：$persistentStore.read / write（Egern 与 Surge/Loon/Stash/Shadowrocket 一致）
 *  - 网络：$httpClient.get / post / put
 *  - 通知：$notification.post
 *  - 结束：$done({})
 *
 * 监听接口:
 *   https://atoken.m.taobao.com/v2/getcvalue
 *   https://atoken.m.taobao.com/api/updateZdata
 *
 * 功能:
 *  - 从 Cookie 提取 cookie2 / unb(munb) / 昵称
 *  - 写入本地持久化：TB_COOKIE、TAOBAO_COOKIE、TB_UNB、TB_NICK、TB_COOKIE_TIME、多账号表
 *  - 可选：青龙 OpenAPI 直连新增/更新/启用环境变量
 *  - 可选：旧式 SyncUrl 同步服务 POST
 *
 * 配置读取优先级：$argument（Loon/Egern 参数） > 持久化键 > ctx.env > 默认值
 */

const $ = new Env("淘宝Cookie自动同步青龙");

const DEFAULTS = {
    Switch: true,
    Notify: true,
    MuteDuplicate: false,
    ShowTimeInNotify: false,
    Debug: true,
    EnvKey: "TB_COOKIE",
    SyncUrl: "",
    ql_url: "",
    ql_client_id: "",
    ql_client_secret: "",
    ql_env_name: "TB_COOKIE"
};

// ============================================================================
// 1. 配置读取（$argument / 持久化 / ctx.env 多源兼容）
// ============================================================================
function cleanValue(v) {
    if (v === undefined || v === null) return "";
    let s = String(v).trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        s = s.slice(1, -1).trim();
    }
    if (s === "{}" || s === "[]" || s === "null" || s === "undefined") return "";
    if (/^YOUR_.+$/i.test(s)) return "";
    return s;
}

function parseArgumentString(str) {
    const map = {};
    if (!str) return map;
    let s = String(str).trim();
    // 兼容 Loon 插件 _compat.$argument=Switch=true&... 这种残留前缀
    const compat = s.match(/^\$?argument=(.+)$/i);
    if (compat) s = compat[1];
    s.split("&").forEach(function (part) {
        const idx = part.indexOf("=");
        if (idx <= 0) return;
        const k = part.substring(0, idx).replace(/^\$argument\.?/i, "").replace(/"/g, "").trim();
        const v = cleanValue(part.substring(idx + 1));
        if (k) map[k] = v;
    });
    return map;
}

function getArgumentMap() {
    let result = {};
    try {
        if (typeof $argument !== "undefined" && $argument) {
            if (typeof $argument === "string") {
                Object.assign(result, parseArgumentString($argument));
            } else if (typeof $argument === "object") {
                Object.keys($argument).forEach(function (k) {
                    if (k === "_compat" && $argument[k] && $argument[k].$argument) {
                        Object.assign(result, parseArgumentString($argument[k].$argument));
                    } else if ($argument[k] && typeof $argument[k] === "object") {
                        // 嵌套对象：只取第一层值
                        Object.keys($argument[k]).forEach(function (kk) {
                            result[kk] = cleanValue($argument[k][kk]);
                        });
                    } else {
                        result[k] = cleanValue($argument[k]);
                    }
                });
            }
        }
    } catch (e) { }
    return result;
}

function getSetting(key, def) {
    const arg = getArgumentMap();
    if (arg[key] !== undefined && arg[key] !== "") return arg[key];

    // Egern 原生 ctx.env（若被以兼容方式注入）
    try {
        if (typeof ctx !== "undefined" && ctx && ctx.env && ctx.env[key] !== undefined && ctx.env[key] !== "") {
            return cleanValue(ctx.env[key]);
        }
    } catch (e) { }

    // 持久化：直接键 / Taobao.Settings 对象
    const directKeys = [
        key,
        "Taobao." + key,
        "@Taobao." + key,
        "Taobao.Settings." + key,
        "@Taobao.Settings." + key
    ];
    for (let i = 0; i < directKeys.length; i++) {
        const v = cleanValue($.getdata(directKeys[i]));
        if (v !== "") return v;
    }

    const jsonKeys = ["Taobao.Settings", "@Taobao.Settings", "Taobao", "@Taobao"];
    for (let i = 0; i < jsonKeys.length; i++) {
        let obj = $.getjson(jsonKeys[i], null);
        if (obj && typeof obj === "object") {
            if (obj.Settings && typeof obj.Settings === "object" && obj.Settings[key] !== undefined) {
                const v = cleanValue(obj.Settings[key]);
                if (v !== "") return v;
            }
            if (obj[key] !== undefined) {
                const v = cleanValue(obj[key]);
                if (v !== "") return v;
            }
        }
    }
    return def;
}

function toBool(val, def) {
    if (val === undefined || val === null || val === "") return !!def;
    if (typeof val === "boolean") return val;
    const s = String(val).trim().toLowerCase();
    if (s === "true" || s === "1" || s === "yes" || s === "on") return true;
    if (s === "false" || s === "0" || s === "no" || s === "off") return false;
    return !!def;
}

function loadSettings() {
    const envKey = cleanValue(getSetting("EnvKey", DEFAULTS.EnvKey)) || "TB_COOKIE";
    return {
        Switch: toBool(getSetting("Switch", DEFAULTS.Switch), true),
        Notify: toBool(getSetting("Notify", DEFAULTS.Notify), true),
        MuteDuplicate: toBool(getSetting("MuteDuplicate", DEFAULTS.MuteDuplicate), false),
        ShowTimeInNotify: toBool(getSetting("ShowTimeInNotify", DEFAULTS.ShowTimeInNotify), false),
        Debug: toBool(getSetting("Debug", DEFAULTS.Debug), true),
        EnvKey: envKey,
        SyncUrl: cleanValue(getSetting("SyncUrl", DEFAULTS.SyncUrl)),
        ql_url: cleanValue(getSetting("ql_url", DEFAULTS.ql_url)).replace(/\/+$/, ""),
        ql_client_id: cleanValue(getSetting("ql_client_id", DEFAULTS.ql_client_id)),
        ql_client_secret: cleanValue(getSetting("ql_client_secret", DEFAULTS.ql_client_secret)),
        ql_env_name: cleanValue(getSetting("ql_env_name", envKey)) || envKey
    };
}

// ============================================================================
// 2. 工具函数
// ============================================================================
function formatTime(date) {
    const d = date || new Date();
    const pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " +
        pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
}

function mask(str, prefixLen, suffixLen) {
    const s = String(str || "");
    if (!s) return "";
    if (s.length <= prefixLen + suffixLen) return s.substring(0, 2) + "***";
    return s.substring(0, prefixLen) + "***" + s.substring(s.length - suffixLen);
}

function getHeader(headers, name) {
    if (!headers) return "";
    const target = String(name).toLowerCase();
    let val = "";
    if (typeof headers.get === "function") {
        val = headers.get(target) || "";
        if (!val && typeof headers.getAll === "function") {
            const all = headers.getAll(target);
            if (Array.isArray(all)) val = all.join("; ");
        }
        return val || "";
    }
    Object.keys(headers).forEach(function (k) {
        if (k.toLowerCase() === target) {
            const v = headers[k];
            val = Array.isArray(v) ? v.join("; ") : (v || "");
        }
    });
    return val;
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

// 统一 HTTP 请求：返回 Promise<{status, headers, body}>
function httpRequest(opts) {
    const method = String(opts.method || "GET").toUpperCase();
    const timeoutMs = opts.timeout || 10000;
    const payload = opts.body === undefined || opts.body === null
        ? undefined
        : (typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body));
    const reqHeaders = opts.headers || {};

    return new Promise(function (resolve, reject) {
        try {
            if ($.isNode()) {
                const lib = opts.url.startsWith("https") ? require("https") : require("http");
                const u = new URL(opts.url);
                const req = lib.request({
                    protocol: u.protocol,
                    hostname: u.hostname,
                    port: u.port || undefined,
                    path: u.pathname + u.search,
                    method: method,
                    headers: reqHeaders,
                    timeout: timeoutMs
                }, function (res) {
                    const chunks = [];
                    res.on("data", function (c) { chunks.push(c); });
                    res.on("end", function () {
                        resolve({
                            status: res.statusCode,
                            headers: res.headers,
                            body: Buffer.concat(chunks).toString("utf8")
                        });
                    });
                });
                req.on("timeout", function () { req.destroy(new Error("timeout")); });
                req.on("error", reject);
                if (payload !== undefined) req.write(payload);
                req.end();
                return;
            }

            if ($.isQuanX()) {
                const qxMethod = method.toLowerCase();
                $task.fetch({
                    url: opts.url,
                    method: method,
                    headers: reqHeaders,
                    body: payload,
                    timeout: timeoutMs
                }).then(function (res) {
                    resolve({
                        status: res.statusCode || res.status || 0,
                        headers: res.headers || {},
                        body: res.body || ""
                    });
                }, reject);
                return;
            }

            // Egern / Loon / Surge / Stash / Shadowrocket 统一走 $httpClient
            const m = method.toLowerCase();
            const fn = (typeof $httpClient !== "undefined" && typeof $httpClient[m] === "function")
                ? $httpClient[m]
                : (typeof $httpClient !== "undefined" ? $httpClient.post : null);
            if (!fn) return reject(new Error("当前环境缺少 $httpClient"));
            const options = {
                url: opts.url,
                headers: reqHeaders,
                body: payload,
                timeout: $.isEgern() || $.isSurge() ? timeoutMs / 1000 : timeoutMs
            };
            if (m !== "get" && m !== "post" && typeof $httpClient[m] !== "function") {
                options.method = method;
            }
            fn.call($httpClient, options, function (err, res, data) {
                if (err) return reject(err);
                resolve({
                    status: (res && (res.statusCode || res.status || res.status)) || 0,
                    headers: (res && res.headers) || {},
                    body: data || ""
                });
            });
        } catch (e) {
            reject(e);
        }
    });
}

function parseBody(res) {
    try {
        return JSON.parse(res.body);
    } catch (e) {
        return { _raw: res.body };
    }
}

// ============================================================================
// 3. 青龙 OpenAPI 同步
// ============================================================================
async function qlAuthToken(qlUrl, clientId, clientSecret) {
    const url = qlUrl + "/open/auth/token?client_id=" + encodeURIComponent(clientId) +
        "&client_secret=" + encodeURIComponent(clientSecret);
    const res = await httpRequest({
        url: url,
        method: "GET",
        headers: { "Accept": "application/json" },
        timeout: 10000
    });
    const data = parseBody(res);
    if (res.status < 200 || res.status >= 300) {
        throw new Error("Token 接口 HTTP " + res.status + " " + JSON.stringify(data).substring(0, 200));
    }
    if (data && data.code === 200 && data.data && data.data.token) return data.data.token;
    throw new Error("获取青龙 Token 失败: " + String((data && data.message) || JSON.stringify(data)).substring(0, 200));
}

async function qlGetEnvs(qlUrl, token, envName) {
    const url = qlUrl + "/open/envs?searchValue=" + encodeURIComponent(envName);
    const res = await httpRequest({
        url: url,
        method: "GET",
        headers: { "Authorization": "Bearer " + token, "Accept": "application/json" },
        timeout: 10000
    });
    const data = parseBody(res);
    if (data && data.code === 200 && Array.isArray(data.data)) return data.data;
    throw new Error("查询青龙环境变量失败: " + String((data && data.message) || JSON.stringify(data)).substring(0, 200));
}

async function qlSyncEnv(qlUrl, token, envName, newValue, unb) {
    const envs = await qlGetEnvs(qlUrl, token, envName);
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

        const res = await httpRequest({
            url: qlUrl + "/open/envs",
            method: "PUT",
            headers: headers,
            body: {
                id: matchedEnv.id,
                name: matchedEnv.name,
                value: finalValue,
                remarks: matchedEnv.remarks || remarkText
            },
            timeout: 10000
        });
        const resJson = parseBody(res);
        if (!resJson || resJson.code !== 200) {
            throw new Error("更新环境变量失败: " + String((resJson && resJson.message) || ("HTTP " + res.status)));
        }

        if (matchedEnv.status === 1) {
            const enRes = await httpRequest({
                url: qlUrl + "/open/envs/enable",
                method: "PUT",
                headers: headers,
                body: [matchedEnv.id],
                timeout: 10000
            });
            const enJson = parseBody(enRes);
            if (!enJson || enJson.code !== 200) {
                throw new Error("启用环境变量失败: " + String((enJson && enJson.message) || ("HTTP " + enRes.status)));
            }
        }
        return { action: "更新", id: matchedEnv.id, enabled: matchedEnv.status === 1 };
    }

    const res = await httpRequest({
        url: qlUrl + "/open/envs",
        method: "POST",
        headers: headers,
        body: [{
            name: envName,
            value: newValue,
            remarks: remarkText
        }],
        timeout: 10000
    });
    const resJson = parseBody(res);
    if (!resJson || resJson.code !== 200) {
        throw new Error("新建环境变量失败: " + String((resJson && resJson.message) || ("HTTP " + res.status)));
    }
    const newId = resJson.data && resJson.data[0] ? resJson.data[0].id : "";
    return { action: "新增", id: newId, enabled: false };
}

// ============================================================================
// 4. 主流程
// ============================================================================
(async function main() {
    try {
        const Settings = loadSettings();

        const requestUrl = (typeof $request !== "undefined" && $request && $request.url) || "";
        // 启动日志：只要脚本被执行就一定能看到这一行
        console.log("[淘宝Cookie] 脚本启动 平台=" + $.platformName() +
            " url=" + (requestUrl || "(无 $request)") +
            " Switch=" + Settings.Switch);

        if (!Settings.Switch) {
            console.log("[淘宝Cookie] 捕获已关闭 (Switch=false)，透传");
            return;
        }

        if (typeof $request === "undefined" || !$request) {
            console.log("[淘宝Cookie] 无 $request（非请求脚本环境），跳过");
            return;
        }

        const cookieHeader = getHeader($request.headers, "Cookie");
        if (!cookieHeader) {
            if (Settings.Debug) console.log("[淘宝Cookie] 请求头无 Cookie，透传");
            return;
        }

        if (cookieHeader.indexOf("cookie2") === -1 ||
            (cookieHeader.indexOf("unb") === -1 && cookieHeader.indexOf("munb") === -1)) {
            if (Settings.Debug) console.log("[淘宝Cookie] Cookie 缺少 cookie2 或 unb/munb，透传 (长度=" + cookieHeader.length + ")");
            return;
        }

        const cookies = parseCookies(cookieHeader);
        const unb = cookies["unb"] || cookies["munb"] || "";
        const cookie2 = cookies["cookie2"] || "";
        let nick = cookies["tracknick"] || cookies["_w_tb_nick"] || unb;
        try { nick = decodeURIComponent(nick); } catch (e) { }

        if (!cookie2 || !unb) {
            if (Settings.Debug) console.log("[淘宝Cookie] Cookie 解析不全 cookie2=" + !!cookie2 + " unb=" + !!unb + "，透传");
            return;
        }

        const envKey = Settings.EnvKey;
        const nowStr = formatTime(new Date());
        const isoNow = new Date().toISOString();

        let accounts = $.getjson("Taobao.Accounts", {});
        if (!accounts || typeof accounts !== "object" || Array.isArray(accounts)) accounts = {};

        const prevEnvCookie = $.getdata(envKey) || $.getdata("TB_COOKIE") || "";
        const isSameSession = !!prevEnvCookie && prevEnvCookie.indexOf(cookie2) !== -1;

        if (Settings.MuteDuplicate && isSameSession) {
            console.log("[淘宝Cookie] 账号 " + nick + " (" + mask(unb, 4, 4) + ") 凭据未变动，静默通过");
            return;
        }

        // 本地持久化
        accounts[unb] = { unb: unb, nick: nick, cookie2: cookie2, cookie: cookieHeader, updatedAt: isoNow };
        $.setdata(JSON.stringify(accounts), "Taobao.Accounts");
        $.setdata(cookieHeader, "Taobao.Cookie_" + unb);
        $.setdata(JSON.stringify(accounts[unb]), "Taobao.Account");

        $.setdata(cookieHeader, envKey);
        $.setdata(cookieHeader, "TB_COOKIE");
        $.setdata(cookieHeader, "TAOBAO_COOKIE");
        $.setdata(unb, "TB_UNB");
        $.setdata(nick, "TB_NICK");
        $.setdata(isoNow, "TB_COOKIE_TIME");

        console.log([
            "[淘宝Cookie] 捕获成功",
            "----------------------------------------",
            "账号昵称: " + nick,
            "账号标识: " + mask(unb, 4, 4) + " (unb)",
            "Cookie2 : " + mask(cookie2, 6, 6),
            "环境变量: " + envKey + (isSameSession ? " (已更新)" : " (新增)"),
            "更新时间: " + nowStr,
            "----------------------------------------"
        ].join("\n"));

        // 远程同步
        let syncStatus = "未配置 (仅保存至本地)";
        let syncFailed = false;

        if (Settings.ql_url && Settings.ql_client_id && Settings.ql_client_secret) {
            console.log("[淘宝Cookie] 青龙同步: 获取 Token...");
            try {
                const token = await qlAuthToken(Settings.ql_url, Settings.ql_client_id, Settings.ql_client_secret);
                console.log("[淘宝Cookie] 青龙同步: 写入环境变量 " + Settings.ql_env_name + "...");
                const result = await qlSyncEnv(Settings.ql_url, token, Settings.ql_env_name, cookieHeader, unb);
                syncStatus = result.action + "青龙环境变量 " + Settings.ql_env_name + " (ID: " + result.id + ")" +
                    (result.enabled ? "，并已自动启用" : "");
                console.log("[淘宝Cookie] 青龙同步成功: " + syncStatus);
            } catch (err) {
                syncFailed = true;
                syncStatus = "青龙同步失败: " + (err && err.message ? err.message : String(err));
                console.log("[淘宝Cookie] " + syncStatus);
            }
        } else if (/^https?:\/\//i.test(Settings.SyncUrl)) {
            try {
                const res = await httpRequest({
                    url: Settings.SyncUrl,
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: {
                        unb: unb,
                        nick: nick,
                        cookie2: cookie2,
                        cookie: cookieHeader,
                        source: $.platformName(),
                        updatedAt: isoNow
                    },
                    timeout: 10000
                });
                if (res.status >= 200 && res.status < 300) {
                    syncStatus = "已同步至 " + Settings.SyncUrl + " (HTTP " + res.status + ")";
                    console.log("[淘宝Cookie] 同步服务成功: " + syncStatus);
                } else {
                    throw new Error("HTTP " + res.status);
                }
            } catch (err) {
                syncFailed = true;
                syncStatus = "同步服务失败: " + (err && err.message ? err.message : String(err));
                console.log("[淘宝Cookie] " + syncStatus);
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
                $.msg("淘宝 Cookie 同步失败", "❌ 远程同步异常", "账号: " + nick + " (" + unb + ")\n原因: " + syncStatus, "tbopen://m.taobao.com");
            } else {
                $.msg("淘宝 Cookie 捕获成功", nick + " (ID: " + unb + ")", body, "tbopen://m.taobao.com");
            }
            console.log("[淘宝Cookie] 通知已发送");
        }
    } catch (err) {
        console.log("[淘宝Cookie] 脚本异常(已透传请求): " + (err && err.stack ? err.stack : String(err)));
    } finally {
        $.done({});
    }
})();

// ============================================================================
// 5. Env 封装（参考 chavyleung / Sliverkiss 写法，Egern 优先于 Node.js 判断）
// ============================================================================
function Env(name) {
    const self = {
        name: name,
        logs: [],

        // 注意顺序：Egern 必须放在 module.exports 之前，否则在 Egern 里会被误判成 Node.js
        getEnv() {
            if (typeof Egern !== "undefined") return "Egern";
            if (typeof $environment !== "undefined" && $environment["surge-version"]) return "Surge";
            if (typeof $environment !== "undefined" && $environment["stash-version"]) return "Stash";
            if (typeof module !== "undefined" && module.exports) return "Node.js";
            if (typeof $task !== "undefined") return "Quantumult X";
            if (typeof $loon !== "undefined") return "Loon";
            if (typeof $rocket !== "undefined") return "Shadowrocket";
            if (typeof $httpClient !== "undefined") return "Surge";
            return "Unknown";
        },
        isEgern() { return self.getEnv() === "Egern"; },
        isNode() { return self.getEnv() === "Node.js"; },
        isQuanX() { return self.getEnv() === "Quantumult X"; },
        isLoon() { return self.getEnv() === "Loon"; },
        isSurge() { return self.getEnv() === "Surge"; },
        isStash() { return self.getEnv() === "Stash"; },
        isShadowrocket() { return self.getEnv() === "Shadowrocket"; },
        platformName() { return self.getEnv(); },

        // 持久化
        getdata(key) {
            let val = null;
            switch (self.getEnv()) {
                case "Egern":
                case "Surge":
                case "Loon":
                case "Stash":
                case "Shadowrocket":
                    val = $persistentStore.read(key);
                    break;
                case "Quantumult X":
                    val = $prefs.valueForKey(key);
                    break;
                case "Node.js":
                    self.data = self.data || {};
                    val = self.data[key];
                    break;
                default:
                    val = null;
            }
            return val === undefined || val === null ? "" : String(val);
        },
        setdata(value, key) {
            const v = value === undefined || value === null ? "" : String(value);
            switch (self.getEnv()) {
                case "Egern":
                case "Surge":
                case "Loon":
                case "Stash":
                case "Shadowrocket":
                    return $persistentStore.write(v, key);
                case "Quantumult X":
                    return $prefs.setValueForKey(v, key);
                case "Node.js":
                    self.data = self.data || {};
                    self.data[key] = v;
                    return true;
                default:
                    return false;
            }
        },
        getjson(key, def) {
            const raw = self.getdata(key);
            if (!raw) return def;
            try { return JSON.parse(raw); } catch (e) { return def; }
        },

        // 通知
        msg(title, subt, desc, url) {
            const attach = url ? (self.getEnv() === "Quantumult X" ? { "open-url": url } : { url: url }) : undefined;
            switch (self.getEnv()) {
                case "Quantumult X":
                    if (typeof $notify !== "undefined") {
                        attach ? $notify(title, subt, desc, attach) : $notify(title, subt, desc);
                    }
                    break;
                case "Egern":
                case "Surge":
                case "Loon":
                case "Stash":
                case "Shadowrocket":
                    if (typeof $notification !== "undefined") {
                        attach ? $notification.post(title, subt, desc, attach) : $notification.post(title, subt, desc);
                    }
                    break;
                default:
                    console.log("[通知] " + title + " - " + subt + "\n" + desc);
            }
        },

        log(...args) {
            console.log(args.join("\n"));
        },

        done(value) {
            try {
                if (self.isNode()) return;
                if (typeof $done !== "undefined") return $done(value || {});
            } catch (e) { }
        }
    };
    return self;
}
