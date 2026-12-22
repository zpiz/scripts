/**
 * 淘宝App Cookie 自动捕获与青龙面板同步脚本（Egern / 全平台版）
 *
 * @name 淘宝Cookie自动同步青龙
 * @description 监听 atoken.m.taobao.com 接口请求，提取 cookie2 / unb 等长效登录凭据，
 *              本地持久化保存并可直接通过青龙 OpenAPI 同步至青龙环境变量（也保留 SyncUrl 同步服务方式）。
 *              结构参考菜鸟 Cookie 脚本（Env 封装 + 多源配置读取 + 青龙 OpenAPI 直连）。
 *
 * 支持平台: Egern / Surge / Loon / Quantumult X / Stash / Shadowrocket
 * 环境变量: TB_COOKIE (默认，可由 EnvKey / ql_env_name 覆盖)
 */

const $ = new Env("淘宝Cookie自动同步青龙");

// ==============================================================================
// 1. 默认配置
// ==============================================================================
const Database = {
    Default: {
        Settings: {
            Switch: true,               // 脚本总开关
            Notify: true,               // 是否弹出系统通知
            MuteDuplicate: false,       // Cookie 未变动时静默跳过
            ShowTimeInNotify: false,    // 通知正文是否附加时间
            Debug: false,               // 详细日志
            EnvKey: "TB_COOKIE",        // 手机本地环境变量键名
            SyncUrl: "",                // 可选：旧式同步服务地址，如 http://192.168.1.15:5005/update_cookie
            ql_url: "",                 // 青龙面板地址，如 http://192.168.1.100:5700
            ql_client_id: "",           // 青龙 OpenAPI Client ID
            ql_client_secret: "",       // 青龙 OpenAPI Client Secret
            ql_env_name: "TB_COOKIE"    // 青龙目标环境变量名称
        }
    },
    Taobao: {
        Settings: {}
    }
};

// ==============================================================================
// 2. 配置读取（BoxJs 单独键值 / JSON 结构体 / 插件 $argument / Egern ctx.env 多源兼容）
// ==============================================================================
function readRawValue(key) {
    if (!key) return null;
    const val = $.getdata(key);
    if (val !== undefined && val !== null) {
        const str = String(val).trim();
        if (str !== "") return str;
    }
    return null;
}

function getArgumentMap() {
    const map = {};
    if (typeof $argument !== "undefined" && $argument) {
        if (typeof $argument === "string") {
            $argument.split("&").forEach(item => {
                const idx = item.indexOf("=");
                if (idx === -1) return;
                const k = item.substring(0, idx).replace(/"/g, "").trim();
                let v = item.substring(idx + 1).replace(/"/g, "").trim();
                try { v = decodeURIComponent(v); } catch (e) { }
                if (k) map[k] = v;
            });
        } else if (typeof $argument === "object") {
            for (const k in $argument) map[k] = String($argument[k]).trim();
        }
    } else if (typeof ctx !== "undefined" && ctx && ctx.env) {
        for (const k in ctx.env) {
            if (ctx.env[k] !== undefined && ctx.env[k] !== null) map[k] = String(ctx.env[k]).trim();
        }
    }
    return map;
}

function readSetting(field, defaultValue = "") {
    // 1. BoxJs 单独键值
    const candidateKeys = [
        `Taobao.Settings.${field}`,
        `@Taobao.Settings.${field}`,
        `Taobao.${field}`,
        `@Taobao.${field}`,
        field
    ];
    for (const k of candidateKeys) {
        const val = readRawValue(k);
        if (val !== null) return val;
    }

    // 2. BoxJs 多模块 JSON
    for (const r of ["Taobao", "@Taobao", "boxjs_app_Taobao"]) {
        try {
            const raw = $.getdata(r);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === "object") {
                    const v = parsed?.Settings?.[field] ?? parsed?.[field] ?? parsed?.Taobao?.Settings?.[field];
                    if (v !== undefined && v !== null && String(v).trim() !== "") return String(v).trim();
                }
            }
        } catch (e) { }
    }

    // 3. 插件参数 $argument / ctx.env
    const argMap = getArgumentMap();
    const argVal = argMap[field] || argMap[`Settings.${field}`] || argMap[`Taobao.${field}`] || argMap[`Taobao.Settings.${field}`];
    if (argVal && !argVal.startsWith("{") && !argVal.startsWith("YOUR_") && argVal.trim() !== "") {
        return argVal.trim();
    }

    return defaultValue;
}

function readBooleanSetting(field, defaultValue = true) {
    const val = readSetting(field, null);
    if (val === null || val === undefined) return defaultValue;
    if (typeof val === "boolean") return val;
    const str = String(val).toLowerCase().trim();
    if (str === "true" || str === "1" || str === "yes" || str === "on") return true;
    if (str === "false" || str === "0" || str === "no" || str === "off") return false;
    return defaultValue;
}

function getENV(database) {
    const D = database?.Default?.Settings || {};
    return {
        Settings: {
            Switch: readBooleanSetting("Switch", D.Switch ?? true),
            Notify: readBooleanSetting("Notify", D.Notify ?? true),
            MuteDuplicate: readBooleanSetting("MuteDuplicate", D.MuteDuplicate ?? false),
            ShowTimeInNotify: readBooleanSetting("ShowTimeInNotify", D.ShowTimeInNotify ?? false),
            Debug: readBooleanSetting("Debug", D.Debug ?? false),
            EnvKey: readSetting("EnvKey", D.EnvKey || "TB_COOKIE"),
            SyncUrl: readSetting("SyncUrl", D.SyncUrl || ""),
            ql_url: readSetting("ql_url", D.ql_url || ""),
            ql_client_id: readSetting("ql_client_id", D.ql_client_id || ""),
            ql_client_secret: readSetting("ql_client_secret", D.ql_client_secret || ""),
            ql_env_name: readSetting("ql_env_name", D.ql_env_name || "TB_COOKIE")
        },
        Configs: {},
        Caches: {}
    };
}

// ==============================================================================
// 3. 辅助函数
// ==============================================================================
function formatTime(date = new Date()) {
    const pad = n => String(n).padStart(2, "0");
    return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function getHeader(headers, name) {
    if (!headers || typeof headers !== "object") return "";
    const lowerName = name.toLowerCase();
    for (const k in headers) {
        if (k.toLowerCase() === lowerName) return String(headers[k]).trim();
    }
    return "";
}

function parseCookie(cookieStr) {
    const cookies = {};
    if (!cookieStr || typeof cookieStr !== "string") return cookies;
    cookieStr.split(";").forEach(pair => {
        const trimmed = pair.trim();
        if (!trimmed) return;
        const idx = trimmed.indexOf("=");
        if (idx > 0) {
            cookies[trimmed.substring(0, idx).trim()] = trimmed.substring(idx + 1).trim();
        }
    });
    return cookies;
}

function mask(str, prefixLen = 4, suffixLen = 4) {
    if (!str) return "未知";
    const s = String(str);
    if (s.length <= prefixLen + suffixLen) {
        return s.length >= 4 ? s.substring(0, 2) + "****" + s.substring(s.length - 2) : "****";
    }
    return s.substring(0, prefixLen) + "****" + s.substring(s.length - suffixLen);
}

function sendHttp(options) {
    return new Promise((resolve, reject) => {
        const method = (options.method || "GET").toUpperCase();
        if (method === "GET") {
            $.get(options, (err, resp, body) => {
                if (err) reject(err);
                else resolve({ resp, body });
            });
        } else {
            options.method = method;
            $.post(options, (err, resp, body) => {
                if (err) reject(err);
                else resolve({ resp, body });
            });
        }
    });
}

// ==============================================================================
// 4. 青龙 OpenAPI 同步
// ==============================================================================
async function qlAuthToken(qlUrl, clientId, clientSecret) {
    const url = `${qlUrl}/open/auth/token?client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(clientSecret)}`;
    const res = await sendHttp({
        url,
        method: "GET",
        headers: { "Accept": "application/json" },
        timeout: 10000
    });
    let data;
    try {
        data = JSON.parse(res.body);
    } catch (e) {
        throw new Error(`青龙 Token 接口响应格式异常 (HTTP ${res?.resp?.statusCode || res?.resp?.status}): ${res?.body}`);
    }
    if (data.code === 200 && data.data?.token) return data.data.token;
    throw new Error(`获取青龙 Token 失败: ${data.message || JSON.stringify(data)}`);
}

async function qlGetEnvs(qlUrl, token, envName) {
    const url = `${qlUrl}/open/envs?searchValue=${encodeURIComponent(envName)}`;
    const res = await sendHttp({
        url,
        method: "GET",
        headers: {
            "Authorization": `Bearer ${token}`,
            "Accept": "application/json"
        },
        timeout: 10000
    });
    let data;
    try {
        data = JSON.parse(res.body);
    } catch (e) {
        throw new Error(`青龙 Envs 接口响应解析失败: ${res?.body}`);
    }
    if (data.code === 200 && Array.isArray(data.data)) return data.data;
    throw new Error(`查询青龙环境变量失败: ${data.message || JSON.stringify(data)}`);
}

async function qlSyncEnv(qlUrl, token, envName, newValue, unb) {
    const envs = await qlGetEnvs(qlUrl, token, envName);
    const targetEnvs = envs.filter(e => e.name === envName);

    let matchedEnv = null;
    if (unb) {
        matchedEnv = targetEnvs.find(e => {
            const val = e.value || "";
            const rem = e.remarks || "";
            return val.includes(`unb=${unb}`) || val.includes(`munb=${unb}`) || rem.includes(unb);
        });
    }
    if (!matchedEnv && targetEnvs.length === 1) matchedEnv = targetEnvs[0];

    const remarkText = unb ? `淘宝_${unb}` : "淘宝账号凭据";

    if (matchedEnv) {
        // 单变量存多账号（换行分隔）时只替换对应行
        let finalValue = newValue;
        const currentVal = matchedEnv.value || "";
        if (currentVal && currentVal.includes("\n")) {
            const lines = currentVal.split("\n").map(l => l.trim()).filter(Boolean);
            let replaced = false;
            const updated = lines.map(line => {
                if (unb && (line.includes(`unb=${unb}`) || line.includes(`munb=${unb}`))) {
                    replaced = true;
                    return newValue;
                }
                return line;
            });
            if (!replaced) updated.push(newValue);
            finalValue = updated.join("\n");
        }

        const res = await sendHttp({
            url: `${qlUrl}/open/envs`,
            method: "PUT",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json;charset=UTF-8"
            },
            body: JSON.stringify({
                id: matchedEnv.id,
                name: matchedEnv.name,
                value: finalValue,
                remarks: matchedEnv.remarks || remarkText
            }),
            timeout: 10000
        });
        const resJson = JSON.parse(res.body);
        if (resJson.code !== 200) throw new Error(`更新环境变量失败: ${resJson.message}`);

        if (matchedEnv.status === 1) {
            await sendHttp({
                url: `${qlUrl}/open/envs/enable`,
                method: "PUT",
                headers: {
                    "Authorization": `Bearer ${token}`,
                    "Content-Type": "application/json;charset=UTF-8"
                },
                body: JSON.stringify([matchedEnv.id]),
                timeout: 10000
            });
        }
        return { action: "更新", id: matchedEnv.id };
    }

    const res = await sendHttp({
        url: `${qlUrl}/open/envs`,
        method: "POST",
        headers: {
            "Authorization": `Bearer ${token}`,
            "Content-Type": "application/json;charset=UTF-8"
        },
        body: JSON.stringify([{
            name: envName,
            value: newValue,
            remarks: remarkText
        }]),
        timeout: 10000
    });
    const resJson = JSON.parse(res.body);
    if (resJson.code !== 200) throw new Error(`新建环境变量失败: ${resJson.message}`);
    return { action: "新增", id: resJson?.data?.[0]?.id };
}

// ==============================================================================
// 5. 主流程
// ==============================================================================
(async () => {
    const { Settings } = getENV(Database);

    if (!Settings.Switch) {
        if (Settings.Debug) $.log("⛔ [淘宝 Cookie] 插件开关已关闭，跳过执行。");
        return;
    }

    if (typeof $request === "undefined" || !$request) {
        if (Settings.Debug) $.log("⛔ [淘宝 Cookie] 无 $request 上下文，跳过执行。");
        return;
    }

    const requestUrl = $request.url || "";
    const headers = $request.headers || {};
    const cookieHeader = getHeader(headers, "Cookie");

    if (Settings.Debug) {
        $.log(`🔎 [淘宝 Cookie] 触发 url=${requestUrl} Cookie=${cookieHeader ? "有" : "无"}(${cookieHeader.length}字符)`);
    }

    if (!cookieHeader) {
        if (Settings.Debug) $.log("⏩ [淘宝 Cookie] 请求头无 Cookie，透传。");
        return;
    }

    // 必须含关键凭据 cookie2 以及账号标识 unb / munb
    if (!cookieHeader.includes("cookie2") || (!cookieHeader.includes("unb") && !cookieHeader.includes("munb"))) {
        if (Settings.Debug) $.log("⏩ [淘宝 Cookie] Cookie 不含 cookie2/unb，透传。");
        return;
    }

    const cookies = parseCookie(cookieHeader);
    const unb = cookies["unb"] || cookies["munb"] || "";
    const cookie2 = cookies["cookie2"] || "";
    let nick = cookies["tracknick"] || cookies["_w_tb_nick"] || unb;
    try { nick = decodeURIComponent(nick); } catch (e) { }

    if (!cookie2 || !unb) {
        if (Settings.Debug) $.log(`⏩ [淘宝 Cookie] Cookie 字段解析不全 (cookie2=${!!cookie2}, unb=${!!unb})，透传。`);
        return;
    }

    const envKey = (Settings.EnvKey || "TB_COOKIE").trim();
    const nowStr = formatTime(new Date());
    const isoNow = new Date().toISOString();

    // 多账号表 & 环境变量
    let accounts = $.getjson("@Taobao.Accounts", {});
    if (typeof accounts !== "object" || accounts === null || Array.isArray(accounts)) accounts = {};

    const prevEnvCookie = $.getdata(envKey) || $.getdata("TB_COOKIE") || "";
    const isSameSession = !!prevEnvCookie && prevEnvCookie.includes(cookie2);

    if (Settings.MuteDuplicate && isSameSession) {
        $.log(`[淘宝 Cookie] 账号 ${nick} (ID: ${unb}) 凭据已存在且未变动，静默通过`);
        return;
    }

    // 写入本地持久化
    accounts[unb] = { unb, nick, cookie2, cookie: cookieHeader, updatedAt: isoNow };
    $.setjson(accounts, "@Taobao.Accounts");
    $.setdata(cookieHeader, `@Taobao.Cookie_${unb}`);
    $.setjson(accounts[unb], "@Taobao.Account");

    $.setdata(cookieHeader, envKey);
    $.setdata(cookieHeader, "TB_COOKIE");
    $.setdata(cookieHeader, "TAOBAO_COOKIE");
    $.setdata(unb, "TB_UNB");
    $.setdata(nick, "TB_NICK");
    $.setdata(isoNow, "TB_COOKIE_TIME");

    $.log(`================== 📦 淘宝 Cookie 捕获 ==================`);
    $.log(`账号昵称 : ${nick}`);
    $.log(`账号标识 : ${mask(unb, 4, 4)} (unb)`);
    $.log(`Cookie2  : ${mask(cookie2, 6, 6)}`);
    $.log(`环境变量 : ${envKey} (手机本地已更新)`);
    $.log(`==========================================================`);

    // 同步状态
    const qlUrl = (Settings.ql_url || "").trim().replace(/\/+$/, "");
    const qlClientId = (Settings.ql_client_id || "").trim();
    const qlClientSecret = (Settings.ql_client_secret || "").trim();
    const qlEnvName = (Settings.ql_env_name || envKey || "TB_COOKIE").trim();
    const syncUrl = (Settings.SyncUrl || "").trim();

    let syncTitle = "淘宝 Cookie 捕获成功";
    let syncSub = `${nick} (ID: ${unb})`;
    let syncDesc;
    let syncOk = false;
    let syncFailed = false;
    const statusText = !isSameSession ? "✨ 凭据已刷新" : "🔄 凭据已写入";
    let descBase = `环境变量: ${envKey} (${statusText})\ncookie2: ${cookie2.substring(0, 10)}...`;

    try {
        if (qlUrl && qlClientId && qlClientSecret) {
            $.log(`🚀 [青龙同步] 正在获取青龙 OpenAPI 访问令牌...`);
            const token = await qlAuthToken(qlUrl, qlClientId, qlClientSecret);
            $.log(`🔄 [青龙同步] 正在同步环境变量 ${qlEnvName}...`);
            const result = await qlSyncEnv(qlUrl, token, qlEnvName, cookieHeader, unb);
            syncOk = true;
            $.log(`🎉 [青龙同步成功] ${result.action}环境变量 ${qlEnvName} (ID: ${result.id || "新建"})`);
            syncDesc = `${descBase}\n远程同步: 已同步至青龙 ${qlEnvName} (${result.action})`;
        } else if (/^https?:\/\//i.test(syncUrl)) {
            $.log(`🚀 [同步服务] 正在 POST 至 ${syncUrl} ...`);
            const res = await sendHttp({
                url: syncUrl,
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    unb, nick, cookie2,
                    cookie: cookieHeader,
                    source: $.isEgern() ? "Egern" : $.platformName(),
                    updatedAt: isoNow
                }),
                timeout: 10000
            });
            const code = res?.resp?.statusCode || res?.resp?.status;
            if (code >= 200 && code < 300) {
                syncOk = true;
                $.log(`🎉 [同步成功] 已同步至 ${syncUrl} (HTTP ${code})`);
                syncDesc = `${descBase}\n远程同步: 已同步至同步服务 (HTTP ${code})`;
            } else {
                throw new Error(`HTTP ${code}`);
            }
        } else {
            syncDesc = `${descBase}\n远程同步: 未配置 (仅保存至手机本地)`;
            if (Settings.Debug) $.log("ℹ️ [淘宝 Cookie] 未配置青龙 OpenAPI / SyncUrl，仅保存本地。");
        }
    } catch (err) {
        const errMsg = err?.message || String(err);
        syncFailed = true;
        $.log(`❌ [同步失败]: ${errMsg}`);
        syncDesc = `${descBase}\n远程同步失败: ${errMsg}`;
        if (Settings.Notify) {
            $.msg("淘宝 Cookie 同步失败", "❌ 远程同步异常", `账号: ${nick} (${unb})\n原因: ${errMsg}`);
        }
    }

    if (Settings.ShowTimeInNotify) syncDesc += `\n更新时间: ${nowStr}`;

    if (Settings.Notify && !syncFailed) {
        $.msg(syncTitle, syncSub, syncDesc, "tbopen://m.taobao.com");
    }

    $.log(`[淘宝 Cookie] 捕获完成 时间=${nowStr}`);
})()
    .catch(err => {
        $.log(`❌ [脚本执行异常]: ${err?.stack || err}`);
    })
    .finally(() => {
        $.done({});
    });

// ==============================================================================
// 6. 跨平台 Env 封装（适配 Egern / Surge / Loon / QuanX / Stash / Shadowrocket / Node）
// ==============================================================================
function Env(name, opts) {
    return new class {
        constructor(name, opts) {
            this.name = name;
            this.logs = [];
            this.isMute = false;
            this.logSeparator = "\n";
            this.startTime = new Date().getTime();
            Object.assign(this, opts);
        }

        isEgern() {
            return typeof Egern !== "undefined";
        }

        isNode() {
            return !this.isEgern() && typeof module !== "undefined" && Boolean(module.exports);
        }

        isQuanX() {
            return typeof $task !== "undefined";
        }

        isLoon() {
            return typeof $loon !== "undefined";
        }

        isShadowrocket() {
            return typeof $rocket !== "undefined";
        }

        isStash() {
            return typeof $environment !== "undefined" && Boolean($environment["stash-version"]);
        }

        isSurge() {
            return typeof $httpClient !== "undefined" && typeof $loon === "undefined" && !this.isEgern();
        }

        // 使用 $persistentStore 持久化的一组平台
        usePersistentStore() {
            return this.isEgern() || this.isSurge() || this.isLoon() || this.isStash() || this.isShadowrocket();
        }

        platformName() {
            if (this.isEgern()) return "Egern";
            if (this.isLoon()) return "Loon";
            if (this.isShadowrocket()) return "Shadowrocket";
            if (this.isStash()) return "Stash";
            if (this.isSurge()) return "Surge";
            if (this.isQuanX()) return "Quantumult X";
            if (isNodeLike()) return "Node.js";
            return "Unknown";
        }

        getdata(key) {
            let val = this.getval(key);
            const match = /^@([^.]+)\.(.+)$/.exec(key);
            if (match) {
                const [, section, prop] = match;
                const raw = this.getval(section);
                const json = section ? (raw === "null" ? null : raw || "{}") : "{}";
                try {
                    const obj = JSON.parse(json);
                    val = prop ? this.lodash_get(obj, prop) : obj;
                } catch (e) {
                    val = "";
                }
            }
            return val;
        }

        setdata(val, key) {
            const match = /^@([^.]+)\.(.+)$/.exec(key);
            if (match) {
                const [, section, prop] = match;
                const raw = this.getval(section);
                const json = section ? (raw === "null" ? null : raw || "{}") : "{}";
                let obj;
                try {
                    obj = JSON.parse(json);
                    if (!obj || typeof obj !== "object") obj = {};
                } catch (e) {
                    obj = {};
                }
                this.lodash_set(obj, prop, val);
                return this.setval(JSON.stringify(obj), section);
            }
            return this.setval(val, key);
        }

        getval(key) {
            if (this.usePersistentStore()) return $persistentStore.read(key);
            if (this.isQuanX()) return $prefs.valueForKey(key);
            if (this.isNode()) {
                this.data = this.loaddata();
                return this.data[key];
            }
            return (this.data && this.data[key]) || null;
        }

        setval(val, key) {
            if (this.usePersistentStore()) return $persistentStore.write(val, key);
            if (this.isQuanX()) return $prefs.setValueForKey(val, key);
            if (this.isNode()) {
                this.data = this.loaddata();
                this.data[key] = val;
                this.writedata();
                return true;
            }
            return false;
        }

        getjson(key, defaultVal) {
            const raw = this.getdata(key);
            if (!raw) return defaultVal;
            try { return JSON.parse(raw); } catch (e) { return defaultVal; }
        }

        setjson(val, key) {
            try { return this.setdata(JSON.stringify(val), key); } catch (e) { return false; }
        }

        lodash_get(source, path, defaultValue = undefined) {
            const paths = path.replace(/\[(\d+)\]/g, ".$1").split(".");
            let result = source;
            for (const p of paths) {
                result = Object(result)[p];
                if (result === undefined) return defaultValue;
            }
            return result;
        }

        lodash_set(obj, path, value) {
            if (Object(obj) !== obj) return obj;
            if (!Array.isArray(path)) path = path.toString().match(/[^.[\]]+/g) || [];
            path.slice(0, -1).reduce((a, c, i) =>
                Object(a[c]) === a[c]
                    ? a[c]
                    : (a[c] = Math.abs(path[i + 1]) >> 0 === +path[i + 1] ? [] : {}),
                obj
            )[path[path.length - 1]] = value;
            return obj;
        }

        // 通用 HTTP GET
        get(opts, callback = () => { }) {
            if (opts.headers) {
                delete opts.headers["Content-Type"];
                delete opts.headers["Content-Length"];
                delete opts.headers["Content-length"];
            }
            if (this.usePersistentStore()) {
                $httpClient.get(opts, (err, resp, body) => {
                    if (!err && resp) {
                        resp.body = body;
                        resp.statusCode = resp.status ? resp.status : resp.statusCode;
                    }
                    callback(err, resp, body);
                });
            } else if (this.isQuanX()) {
                $task.fetch(opts).then(
                    resp => {
                        const { statusCode, headers, body } = resp;
                        callback(null, { status: statusCode, statusCode, headers, body }, body);
                    },
                    err => callback(err)
                );
            } else if (this.isNode()) {
                const http = opts.url.startsWith("https") ? require("https") : require("http");
                const urlObj = new URL(opts.url);
                const req = http.request({
                    hostname: urlObj.hostname,
                    port: urlObj.port,
                    path: urlObj.pathname + urlObj.search,
                    method: "GET",
                    headers: opts.headers
                }, res => {
                    let body = "";
                    res.on("data", chunk => body += chunk);
                    res.on("end", () => callback(null, { statusCode: res.statusCode, body }, body));
                });
                req.on("error", err => callback(err));
                req.end();
            }
        }

        // 通用 HTTP POST / PUT
        post(opts, callback = () => { }) {
            const method = (opts.method || "POST").toUpperCase();
            if (this.usePersistentStore()) {
                opts.method = method;
                const lower = method.toLowerCase();
                const fn = typeof $httpClient[lower] === "function" ? $httpClient[lower] : $httpClient.post;
                fn(opts, (err, resp, body) => {
                    if (!err && resp) {
                        resp.body = body;
                        resp.statusCode = resp.status ? resp.status : resp.statusCode;
                    }
                    callback(err, resp, body);
                });
            } else if (this.isQuanX()) {
                opts.method = method;
                $task.fetch(opts).then(
                    resp => {
                        const { statusCode, headers, body } = resp;
                        callback(null, { status: statusCode, statusCode, headers, body }, body);
                    },
                    err => callback(err)
                );
            } else if (this.isNode()) {
                const http = opts.url.startsWith("https") ? require("https") : require("http");
                const urlObj = new URL(opts.url);
                const req = http.request({
                    hostname: urlObj.hostname,
                    port: urlObj.port,
                    path: urlObj.pathname + urlObj.search,
                    method,
                    headers: opts.headers
                }, res => {
                    let body = "";
                    res.on("data", chunk => body += chunk);
                    res.on("end", () => callback(null, { statusCode: res.statusCode, body }, body));
                });
                req.on("error", err => callback(err));
                if (opts.body) req.write(opts.body);
                req.end();
            }
        }

        msg(title = this.name, subt = "", desc = "", opts) {
            if (this.isMute) return;
            let attach;
            if (opts) {
                const url = typeof opts === "string" ? opts : (opts.url || opts.openUrl || opts["open-url"]);
                if (this.isQuanX()) attach = { "open-url": url };
                else if (this.isLoon()) attach = { openUrl: url };
                else attach = { url };
            }
            if (this.usePersistentStore()) {
                if (typeof $notification !== "undefined") {
                    attach ? $notification.post(title, subt, desc, attach) : $notification.post(title, subt, desc);
                }
            } else if (this.isQuanX()) {
                if (typeof $notify !== "undefined") {
                    attach ? $notify(title, subt, desc, attach) : $notify(title, subt, desc);
                }
            }
            this.log(`📢 [通知] ${title} - ${subt}\n${desc}`);
        }

        log(...logs) {
            if (logs.length > 0) this.logs = [...this.logs, ...logs];
            console.log(logs.join(this.logSeparator));
        }

        loaddata() {
            if (this.isNode()) {
                try {
                    this.fs = this.fs || require("fs");
                    this.path = this.path || require("path");
                    const cur = this.path.resolve("taobao_data.json");
                    if (this.fs.existsSync(cur)) return JSON.parse(this.fs.readFileSync(cur, "utf-8"));
                } catch (e) { }
            }
            return {};
        }

        writedata() {
            if (this.isNode()) {
                try {
                    this.fs = this.fs || require("fs");
                    this.path = this.path || require("path");
                    this.fs.writeFileSync(this.path.resolve("taobao_data.json"), JSON.stringify(this.data, null, 2), "utf-8");
                } catch (e) { }
            }
        }

        done(val = {}) {
            if (typeof $done !== "undefined") $done(val);
        }
    }(name, opts);
}

// Node 环境判断（用于 platformName）
function isNodeLike() {
    return typeof module !== "undefined" && Boolean(module.exports);
}
