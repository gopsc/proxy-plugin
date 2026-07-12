// 代理服务器基础地址（不带路径）
const PROXY_BASE = "http://dnfs.qsont.love:9201";

// 暂存原始 URL 的 origin（协议+主机+端口，不带路径）
const originByRequestId = {};
const originByProxyUrl = {};
// 按标签页记录原始 origin，用于子资源直接请求代理服务器时补头
// 场景：主文档重定向后，浏览器地址栏若显示代理地址，页面里的相对资源
// 会被直接请求到代理服务器（而非原始站），此时需要用 tab 记录的 origin 补 Target-Url
const originByTab = {};

// 第一步：在请求发出前，将原始 URL 重定向到代理服务器，并保留原路径
chrome.webRequest.onBeforeRequest.addListener(
  (details) => {
    const originalUrl = details.url;

    // 已经是发往代理服务器的请求则跳过重定向，避免无限循环
    // （这些请求会在 onBeforeSendHeaders 中用 originByTab 补 Target-Url 头）
    if (originalUrl.startsWith(PROXY_BASE)) {
      return {};
    }

    if (!originalUrl.startsWith("http://") && !originalUrl.startsWith("https://")) {
      return {};
    }

    let url;
    try {
      url = new URL(originalUrl);
    } catch (e) {
      return {};
    }

    const origin = url.origin;
    const path = url.pathname + url.search;
    const proxyUrl = PROXY_BASE + path;

    console.log("[ProxyRedirect] onBeforeRequest 原始URL:", originalUrl, "| 代理URL:", proxyUrl, "| origin:", origin, "| tabId:", details.tabId, "| type:", details.type);

    originByRequestId[details.requestId] = origin;
    originByProxyUrl[proxyUrl] = origin;
    // 记录该标签页的原始 origin（主框架和子框架都记录，主框架会覆盖子框架）
    if (details.tabId >= 0) {
      originByTab[details.tabId] = origin;
    }

    return { redirectUrl: proxyUrl };
  },
  { urls: ["<all_urls>"] },
  ["blocking"]
);

// 第二步：在发送请求头前，注入 Target-Url 头
chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    // 三级查找：requestId → 代理URL → 标签页origin
    let targetUrl = originByRequestId[details.requestId];
    if (!targetUrl) {
      targetUrl = originByProxyUrl[details.url];
    }
    // 对于直接发往代理服务器的子资源请求，用标签页记录的 origin
    if (!targetUrl && details.tabId >= 0) {
      targetUrl = originByTab[details.tabId];
    }

    if (!targetUrl) {
      console.log("[ProxyRedirect] onBeforeSendHeaders 未找到 origin | url:", details.url, "| tabId:", details.tabId);
      return {};
    }

    // 移除已存在的同名头，避免重复
    details.requestHeaders = details.requestHeaders.filter(
      (h) => h.name.toLowerCase() !== "target-url"
    );

    details.requestHeaders.push({
      name: "Target-Url",
      value: targetUrl,
    });

    console.log("[ProxyRedirect] onBeforeSendHeaders 已添加 Target-Url:", targetUrl, "| url:", details.url);

    return { requestHeaders: details.requestHeaders };
  },
  { urls: ["<all_urls>"] },
  ["blocking", "requestHeaders"]
);

// 请求结束后清理 requestId 映射（不清 originByTab，子资源仍需用）
chrome.webRequest.onCompleted.addListener(
  (details) => {
    delete originByRequestId[details.requestId];
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    delete originByRequestId[details.requestId];
  },
  { urls: ["<all_urls>"] }
);

// 标签页关闭时清理
chrome.tabs.onRemoved.addListener((tabId) => {
  delete originByTab[tabId];
});
