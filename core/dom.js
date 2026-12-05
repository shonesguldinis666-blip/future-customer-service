(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const SELECTORS = Object.freeze({
    incoming: ".messageNotMe",
    outgoing: ".messageIsMe",
    productCard: ".msgItemWrap",
    messageContainers: ".messageNotMe, .msgItemWrap",
    composer: 'textarea, [contenteditable="true"], [role="textbox"]',
    button: 'button, [role="button"]'
  });

  function isElement(value) {
    return typeof Element !== "undefined" && value instanceof Element;
  }

  function visible(element) {
    if (!isElement(element)) return false;
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 20 && rect.height > 16 && style.visibility !== "hidden" && style.display !== "none";
  }

  function isCustomerServicePage() {
    const route = `${location.hostname}${location.pathname}${location.search}`;
    if (/^im\.jinritemai\.com/i.test(location.hostname)) return true;
    if (/(^|[\/_-])(im|chat|service|customer)([\/_-]|$)/i.test(route)) return true;
    const pageText = (document.body?.innerText || "").slice(0, 5000);
    return /飞鸽|客服消息|接待中心|会话列表/.test(pageText);
  }

  function editorCandidates(host) {
    return Array.from(document.querySelectorAll(SELECTORS.composer))
      .filter(element => !host?.contains(element) && visible(element))
      .map(element => ({ element, rect: element.getBoundingClientRect() }))
      .filter(item => item.rect.width >= 180 && item.rect.bottom > window.innerHeight * 0.55)
      .sort((a, b) => (b.rect.bottom + b.rect.width) - (a.rect.bottom + a.rect.width));
  }

  function getComposer(host) {
    return editorCandidates(host)[0]?.element || null;
  }

  function readComposer(composer) {
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) return composer.value;
    return composer?.innerText || composer?.textContent || "";
  }

  function writeComposer(composer, text) {
    if (!composer) return false;
    composer.focus();
    if (composer instanceof HTMLTextAreaElement || composer instanceof HTMLInputElement) {
      const prototype = composer instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
      if (setter) setter.call(composer, text); else composer.value = text;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
      composer.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(composer);
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand("insertText", false, text);
    composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return true;
  }

  function findSendButton(composer, host) {
    if (!composer) return null;
    const composerRect = composer.getBoundingClientRect();
    return Array.from(document.querySelectorAll(SELECTORS.button)).find(button => {
      if (!visible(button) || host?.contains(button)) return false;
      const label = `${button.textContent || ""} ${button.getAttribute("aria-label") || ""} ${button.getAttribute("title") || ""}`;
      const normalized = label.replace(/\s+/g, "").toLowerCase();
      if (normalized !== "发送" && normalized !== "send") return false;
      const rect = button.getBoundingClientRect();
      return Math.abs(rect.bottom - composerRect.bottom) < 180 && Math.abs(rect.left - composerRect.right) < 420;
    }) || null;
  }

  function conversationIdentity(host) {
    const composer = getComposer(host);
    const label = `${composer?.getAttribute("placeholder") || ""} ${composer?.getAttribute("aria-label") || ""}`;
    const recipient = label.match(/发送给\s*([^，,]+)/)?.[1]?.trim() || "";
    return {
      key: `${location.pathname}|${recipient || "unknown"}`,
      recipient,
      composer
    };
  }

  function health(host) {
    const page = isCustomerServicePage();
    const identity = conversationIdentity(host);
    const composerReady = Boolean(identity.composer);
    const conversationReady = Boolean(identity.recipient);
    const healthy = page && composerReady && conversationReady;
    const reason = !page ? "当前不是客服会话页"
      : !composerReady ? "未找到消息输入框"
        : !conversationReady ? "未识别当前顾客会话" : "正常";
    return { healthy, reason, page, composerReady, conversationReady, ...identity };
  }

  function sourceFromElement(element) {
    const attributes = Array.from(element?.attributes || [])
      .map(attribute => `${attribute.name}=${attribute.value}`).join(" ");
    const text = (element?.textContent || "").trim();
    return `${element?.getAttribute?.("href") || ""} ${attributes} ${text}`.trim();
  }

  core.dom = {
    SELECTORS, isElement, visible, isCustomerServicePage, editorCandidates, getComposer,
    readComposer, writeComposer, findSendButton, conversationIdentity, health, sourceFromElement
  };
})();
