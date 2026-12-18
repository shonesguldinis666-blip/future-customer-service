(() => {
  "use strict";

  if (window.__DOUYIN_SERVICE_ASSISTANT__) return;
  window.__DOUYIN_SERVICE_ASSISTANT__ = true;

  const core = globalThis.__DCSA_CORE__;
  const requiredModules = [
    "catalog", "dom", "eventParser", "context", "policy", "reply", "sendGate", "escalation",
    "analyticsStore", "analyticsEngine", "metrics", "insights", "reports", "analyticsDashboard",
    "shop", "service", "serviceCenter", "brain"
  ];
  if (!core || requiredModules.some(name => !core[name])) {
    console.error("[抖店客服助手] 核心模块未完整载入，自动发送已停止");
    return;
  }

  const AUTO_SEND_STORAGE_KEY = "douyinCustomerServiceAutoSend";
  const ARM_DELAY_MS = 2200;
  const { catalog: catalogTools, dom, eventParser, policy, reply: replyEngine } = core;
  const contextStore = new core.context.ConversationStore();
  const sendGate = new core.sendGate.SendGate();
  const escalationManager = new core.escalation.EscalationManager();
  const analyticsStore = new core.analyticsStore.AnalyticsStore();
  const analyticsEngine = new core.analyticsEngine.AnalyticsEngine(analyticsStore);
  const initialScope = core.shop.scope(location.href);
  const shopStore = new core.shop.ShopStore(initialScope);
  const dialogue = new core.service.Dialogue();
  const brainMemory = new core.brain.Memory();
  const messageEpochs = new Map();
  let rulesRevision = 0;
  let rulesReady = Promise.resolve();

  let products = [];
  let autoSendEnabled = true;
  let armed = false;
  let armTimer = 0;
  let processTimer = 0;
  let pendingNodes = [];
  let sendQueue = Promise.resolve();
  let activeConversationKey = "";
  let domHealth = { healthy: false, reason: "正在初始化" };
  const seenNodes = new WeakSet();
  const greetedConversations = new Set();
  const auditEntries = [];

  const host = document.createElement("div");
  host.id = "douyin-service-assistant-host";
  document.documentElement.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      .panel { position: fixed; right: 18px; bottom: 22px; z-index: 2147483646; width: 330px; border: 1px solid rgba(0,0,0,.1); border-radius: 14px; background: #fff; color: #202124; box-shadow: 0 12px 36px rgba(0,0,0,.18); font: 14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; overflow: hidden; }
      .head { display: flex; align-items: center; justify-content: space-between; padding: 11px 14px; background: #17181a; color: white; }
      .title { font-weight: 650; }
      .version { margin-left: 7px; color: #aeb4bd; font-size: 11px; }
      .collapse { border: 0; background: transparent; color: white; cursor: pointer; font-size: 17px; }
      .body { padding: 12px; }
      .mode, .healthRow, .conversationRow, .toolRow { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .badge { color: #16803c; font-weight: 650; }
      .badge.paused { color: #b54708; }
      .pause { border: 0; border-radius: 8px; padding: 7px 11px; background: #f1f3f5; color: #202124; cursor: pointer; }
      .healthRow { margin-top: 9px; padding-top: 8px; border-top: 1px solid #eef0f2; color: #667085; font-size: 12px; }
      .conversationRow { margin-top: 7px; color: #667085; font-size: 12px; }
      .health.ok { color: #16803c; }
      .health.bad { color: #b42318; }
      .conversationState.ok { color: #16803c; }
      .conversationState.human { color: #b42318; font-weight: 650; }
      .resume { border: 0; border-radius: 7px; padding: 5px 8px; background: #fff1f0; color: #b42318; cursor: pointer; }
      .resume[hidden] { display: none; }
      .toolRow { margin-top: 9px; }
      .analyticsOpen { width: 100%; border: 0; border-radius: 8px; padding: 8px 11px; background: #eef4ff; color: #155eef; font-weight: 650; cursor: pointer; }
      .status { margin-top: 9px; color: #667085; }
      .recent { margin-top: 9px; padding: 9px; border-radius: 8px; background: #f7f8fa; color: #4a4f57; max-height: 96px; overflow: auto; }
      .hint { margin-top: 8px; color: #8a9099; font-size: 12px; }
      .collapsed .body { display: none; }
    </style>
    <section class="panel">
      <div class="head"><span class="title">未来客服<span class="version">0.7.0</span></span><button class="collapse" title="收起">—</button></div>
      <div class="body">
        <div class="mode"><span class="badge">自动发送：已开启</span><button class="pause">暂停</button></div>
        <div class="healthRow"><span>页面识别</span><span class="health bad">检查中</span></div>
        <div class="conversationRow"><span>当前会话</span><span><span class="conversationState ok">自动接待</span><button class="resume" hidden>恢复自动</button></span></div>
        <div class="toolRow"><button class="analyticsOpen">打开未来数据中心</button></div>
        <div class="toolRow"><button class="pause rulesOpen">店铺规则</button><button class="pause handoffOpen">人工接管</button><button class="pause evidenceOpen">运行记录</button></div>
        <div class="status">正在读取商品资料…</div>
        <div class="recent">等待顾客发送商品链接</div>
        <div class="hint">仅自动回复确认的顾客新消息和基础问题；系统、退款、售后、低置信度及页面异常消息一律不发送。</div>
      </div>
    </section>
    <div class="analyticsMount"></div><div class="serviceMount"></div>`;

  const panel = root.querySelector(".panel");
  const badgeEl = root.querySelector(".badge");
  const pauseEl = root.querySelector(".pause");
  const healthEl = root.querySelector(".health");
  const conversationStateEl = root.querySelector(".conversationState");
  const resumeEl = root.querySelector(".resume");
  const statusEl = root.querySelector(".status");
  const recentEl = root.querySelector(".recent");
  const serviceCenter = new core.serviceCenter.ServiceCenter({
    mount: root.querySelector(".serviceMount"), store: shopStore,
    getProducts: () => products,
    getCurrentKey: () => dom.conversationIdentity(host).key,
    onResume: key => { escalationManager.resume(key); updateConversationStateUi(key); },
    onRules: () => { rulesRevision += 1; updateModeUi(); }
  });
  root.querySelector(".rulesOpen").addEventListener("click", () => serviceCenter.open("rules"));
  root.querySelector(".handoffOpen").addEventListener("click", () => serviceCenter.open("handoff"));
  root.querySelector(".evidenceOpen").addEventListener("click", () => serviceCenter.open("evidence"));
  const analyticsDashboard = new core.analyticsDashboard.AnalyticsDashboard({
    mount: root.querySelector(".analyticsMount"),
    trigger: root.querySelector(".analyticsOpen"),
    store: analyticsStore,
    engine: analyticsEngine
  });
  window.__DOUYIN_SERVICE_ANALYTICS__ = {
    snapshot: () => analyticsStore.snapshot(),
    metrics: (range = "today") => analyticsStore.snapshot().then(dataset => core.metrics.buildMetrics(dataset, range))
  };

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function updateModeUi() {
    badgeEl.textContent = autoSendEnabled ? `${core.shop.MODES[shopStore.rules.mode]}：已开启` : "接待：已暂停";
    badgeEl.classList.toggle("paused", !autoSendEnabled);
    pauseEl.textContent = autoSendEnabled ? "暂停" : "开启";
  }

  function updateHealthUi(health) {
    healthEl.textContent = health.healthy ? "正常" : `暂停：${health.reason}`;
    healthEl.classList.toggle("ok", health.healthy);
    healthEl.classList.toggle("bad", !health.healthy);
  }

  function handoffLabel(reason) {
    if (reason === "customer_requested_human") return "顾客要求人工";
    if (reason === "repeated_unresolved") return "连续两次未解决";
    if (/^intent_(risk|authenticity_dispute|return_policy)$/.test(reason)) return "风险问题待人工";
    return "等待人工处理";
  }

  function updateConversationStateUi(conversationKey = activeConversationKey) {
    const state = escalationManager.get(conversationKey);
    conversationStateEl.textContent = state.paused ? handoffLabel(state.reason) : "自动接待";
    conversationStateEl.classList.toggle("ok", !state.paused);
    conversationStateEl.classList.toggle("human", state.paused);
    resumeEl.hidden = !state.paused;
  }

  function audit(stage, details = {}) {
    const entry = { at: new Date().toISOString(), stage, ...details };
    auditEntries.push(entry);
    if (auditEntries.length > 100) auditEntries.shift();
    console.debug("[抖店客服助手]", entry);
    window.__DOUYIN_SERVICE_ASSISTANT_AUDIT__ = auditEntries;
  }

  async function captureAnalytics(payload) {
    try {
      const record = await analyticsEngine.capture(payload);
      audit("ANALYTICS_STORED", {
        eventId: record?.id || null,
        eventType: record?.eventType || null,
        intent: record?.intent || null,
        action: record?.handling?.policyAction || null
      });
      return record;
    } catch (error) {
      audit("ANALYTICS_ERROR", { operation: "capture", message: String(error) });
      return null;
    }
  }

  async function markAnalyticsSent(eventId) {
    if (!eventId) return;
    try {
      await analyticsEngine.markSent(eventId);
    } catch (error) {
      audit("ANALYTICS_ERROR", { operation: "mark_sent", message: String(error) });
    }
  }

  async function markAnalyticsFailure(eventId, reason) {
    if (!eventId) return;
    try {
      await analyticsEngine.markSendFailure(eventId, reason);
    } catch (error) {
      audit("ANALYTICS_ERROR", { operation: "mark_failure", message: String(error) });
    }
  }

  async function recordAnalyticsHealth(health) {
    try {
      await analyticsEngine.recordDomHealth(health);
    } catch (error) {
      audit("ANALYTICS_ERROR", { operation: "dom_health", message: String(error) });
    }
  }

  function extractShipping(text) {
    return text.match(/(?:预售\s*)?\d+天内发货/)?.[0] || null;
  }

  function extractCourier(text) {
    const afterVerb = text.match(/(?:默认发|发|快递[:：]?\s*)(顺丰|中通|圆通|申通|韵达|极兔|邮政|EMS|京东物流|德邦)/i);
    if (afterVerb?.[1]) return afterVerb[1];
    return text.match(/(顺丰|中通|圆通|申通|韵达|极兔|邮政|EMS|京东物流|德邦)(?:快递|物流)/i)?.[1] || null;
  }

  function visibleContextProduct() {
    const panels = Array.from(document.querySelectorAll('[role="tabpanel"]')).filter(element => {
      if (!dom.visible(element)) return false;
      return element.getBoundingClientRect().left > window.innerWidth * 0.5;
    });
    const labels = Array.from(document.querySelectorAll("body *")).filter(element => {
      if (element.children.length || !dom.visible(element)) return false;
      return (element.textContent || "").trim() === "咨询宝贝";
    });
    for (const label of labels) {
      let parent = label.parentElement;
      for (let depth = 0; parent && depth < 8; depth += 1, parent = parent.parentElement) {
        const rect = parent.getBoundingClientRect();
        if (rect.left > window.innerWidth * 0.55 && rect.width > 220 && dom.visible(parent)) panels.push(parent);
      }
    }
    panels.sort((a, b) => {
      const aText = a.textContent || "";
      const bText = b.textContent || "";
      const score = text => (/咨询宝贝/.test(text) ? 3 : 0) + (/邀请下单|规格属性|商品视频/.test(text) ? 2 : 0);
      return score(bText) - score(aText) || aText.length - bText.length;
    });
    for (const candidate of panels) {
      const product = catalogTools.findProduct(products, candidate.textContent || "");
      if (product) return product;
    }
    return null;
  }

  function shippingForProduct(product) {
    const cards = Array.from(document.querySelectorAll(dom.SELECTORS.productCard)).reverse();
    for (const card of cards) {
      const source = dom.sourceFromElement(card);
      if (catalogTools.findProduct(products, source)?.id === product.id) return extractShipping(source);
    }
    return null;
  }

  function courierForProduct(product) {
    const cards = Array.from(document.querySelectorAll(dom.SELECTORS.productCard)).reverse();
    for (const card of cards) {
      const source = dom.sourceFromElement(card);
      if (catalogTools.findProduct(products, source)?.id === product.id) return extractCourier(source);
    }
    return null;
  }

  function currentContext(conversationKey, message = "") {
    const mentioned = catalogTools.findProduct(products, message);
    if (mentioned) {
      return contextStore.setProduct(conversationKey, mentioned, {
        source: "customer_text", confidence: 0.96,
        shipping: shippingForProduct(mentioned), courier: courierForProduct(mentioned)
      });
    }
    const visibleProduct = visibleContextProduct();
    return contextStore.resolve(
      conversationKey,
      visibleProduct,
      visibleProduct ? shippingForProduct(visibleProduct) : null,
      visibleProduct ? courierForProduct(visibleProduct) : null
    );
  }

  function markExistingHistory() {
    document.querySelectorAll(dom.SELECTORS.messageContainers).forEach(element => seenNodes.add(element));
  }

  function scheduleArming(reason = "初始化") {
    clearTimeout(armTimer);
    armed = false;
    const expectedKey = dom.conversationIdentity(host).key;
    armTimer = window.setTimeout(async () => {
      markExistingHistory();
      const latest = dom.health(host);
      domHealth = latest;
      updateHealthUi(latest);
      activeConversationKey = latest.key;
      if (latest.key !== expectedKey || !latest.healthy) {
        audit("ARM_BLOCKED", { reason: latest.reason, expectedKey, actualKey: latest.key });
        setStatus(`自动发送待命中：${latest.reason}`);
        return;
      }
      const savedHandoff = await shopStore.getHandoff(activeConversationKey);
      if (dom.conversationIdentity(host).key !== expectedKey) return;
      if (savedHandoff?.status === "pending") escalationManager.pause(activeConversationKey, savedHandoff.reason);
      armed = true;
      updateConversationStateUi(activeConversationKey);
      audit("ARMED", { reason, conversationKey: activeConversationKey });
      setStatus(autoSendEnabled ? `已载入 ${products.length} 件商品，等待顾客新消息` : "自动发送已暂停");
    }, ARM_DELAY_MS);
  }

  function refreshConversationBoundary() {
    const identity = dom.conversationIdentity(host);
    if (!activeConversationKey) {
      activeConversationKey = identity.key;
      return false;
    }
    if (identity.key === activeConversationKey) return false;
    audit("CONVERSATION_CHANGED", { from: activeConversationKey, to: identity.key });
    activeConversationKey = identity.key;
    updateConversationStateUi(activeConversationKey);
    markExistingHistory();
    scheduleArming("切换会话");
    return true;
  }

  function describeBlocked(reason) {
    if (/refund|aftersale|order_closed|platform|system|sender_system/.test(reason)) return "系统或售后消息已拦截，不会自动回复";
    if (/risk|authenticity|return_policy/.test(reason)) return "检测到风险或售后问题，本条未自动发送";
    if (/missing_product|product_low_confidence/.test(reason)) return "未能确认当前商品，本条未自动发送";
    if (/missing_shipping_promise|missing_courier/.test(reason)) return "页面里没有找到可靠的发货信息，本条未自动发送";
    if (/customer_requested_human|conversation_handoff/.test(reason)) return "顾客要求人工处理，当前会话已暂停自动回复";
    if (/repeated_unresolved/.test(reason)) return "连续两次未能可靠回答，当前会话已暂停自动回复";
    if (/dom_unhealthy|page_not_ready/.test(reason)) return "页面识别异常，自动发送已暂停";
    return "本条不属于可自动回复的基础问题";
  }

  async function sendReply({ text, dedupeKey, statusLabel, decision, conversationKey, analyticsEventId, productId, handoffAck = false, revision = rulesRevision, epoch }) {
    const shouldGreet = !dialogue.get(conversationKey)?.greeted;
    const outgoingText = dialogue.style(text, conversationKey, productId, shopStore.rules);
    if (revision !== rulesRevision || (epoch && messageEpochs.get(conversationKey) !== epoch) || !initialScope || core.shop.scope(location.href) !== initialScope || shopStore.rules.mode === "draft") return false;
    const safety = policy.inspectReply(outgoingText);
    if (shopStore.rules.forbidden.split(/[\n，,、]/).map(s => s.trim()).filter(Boolean).some(s => outgoingText.includes(s))) {
      safety.safe = false;
      safety.reason = "shop_forbidden_phrase";
    }
    const latestHealth = dom.health(host);
    domHealth = latestHealth;
    updateHealthUi(latestHealth);
    const gateDecision = sendGate.check({
      enabled: autoSendEnabled,
      armed,
      pageReady: latestHealth.healthy && latestHealth.key === conversationKey,
      conversationAllowed: handoffAck || !escalationManager.isPaused(conversationKey),
      decision,
      safety,
      dedupeKey
    });
    if (!gateDecision.allowed) {
      audit("SEND_BLOCKED", { reason: gateDecision.reason, dedupeKey, conversationKey });
      await markAnalyticsFailure(analyticsEventId, gateDecision.reason);
      if (gateDecision.reason !== "duplicate") setStatus(describeBlocked(gateDecision.reason));
      return;
    }

    sendGate.reserve(dedupeKey);
    const composer = latestHealth.composer;
    if ((dom.readComposer(composer) || "").trim()) {
      sendGate.release(dedupeKey);
      audit("SEND_BLOCKED", { reason: "human_draft_present", conversationKey });
      await markAnalyticsFailure(analyticsEventId, "human_draft_present");
      setStatus("输入框中已有人工内容，本条未自动发送");
      return;
    }

    dom.writeComposer(composer, outgoingText);
    await new Promise(resolve => setTimeout(resolve, 140));
    if (!autoSendEnabled || revision !== rulesRevision || (epoch && messageEpochs.get(conversationKey) !== epoch) || shopStore.rules.mode === "draft" ||
        core.shop.scope(location.href) !== initialScope || (!handoffAck && escalationManager.isPaused(conversationKey))) {
      if (dom.readComposer(composer) === outgoingText) dom.writeComposer(composer, "");
      sendGate.release(dedupeKey);
      await markAnalyticsFailure(analyticsEventId, "settings_changed_before_send");
      return false;
    }
    if (dom.conversationIdentity(host).key !== conversationKey) {
      if (dom.readComposer(composer) === outgoingText) dom.writeComposer(composer, "");
      sendGate.release(dedupeKey);
      audit("SEND_BLOCKED", { reason: "conversation_changed_before_send", conversationKey });
      await markAnalyticsFailure(analyticsEventId, "conversation_changed_before_send");
      setStatus("发送前检测到会话已切换，本条已取消");
      return;
    }
    if (dom.readComposer(composer).trim() !== outgoingText.trim()) {
      sendGate.release(dedupeKey);
      audit("SEND_FAILED", { reason: "composer_write_failed", conversationKey });
      await markAnalyticsFailure(analyticsEventId, "composer_write_failed");
      setStatus(`${statusLabel}，但填入失败，未发送`);
      return;
    }

    const sendButton = dom.findSendButton(composer, host);
    if (!sendButton || sendButton.getAttribute("aria-disabled") === "true" || sendButton.disabled) {
      dom.writeComposer(composer, "");
      sendGate.release(dedupeKey);
      audit("SEND_FAILED", { reason: "send_button_unavailable", conversationKey });
      await markAnalyticsFailure(analyticsEventId, "send_button_unavailable");
      setStatus(`${statusLabel}，但没有找到可用发送按钮`);
      return;
    }

    const matchingReplies = () => Array.from(document.querySelectorAll(dom.SELECTORS.outgoing))
      .filter(element => (element.textContent || "").includes(outgoingText)).length;
    const previousMatches = matchingReplies();
    sendButton.click();
    let sentVisible = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 300));
      if (dom.conversationIdentity(host).key !== conversationKey) break;
      if (matchingReplies() > previousMatches) { sentVisible = true; break; }
    }
    sendGate.markSent(dedupeKey);
    if (!sentVisible) {
      await markAnalyticsFailure(analyticsEventId, "send_not_confirmed");
      audit("SEND_UNCONFIRMED", { conversationKey, dedupeKey });
      setStatus(`${statusLabel}，已点击发送但页面未确认发送状态`);
      return;
    }
    if (shouldGreet) greetedConversations.add(conversationKey);
    dialogue.sent(conversationKey, productId);
    brainMemory.append(conversationKey, productId, "assistant", outgoingText);
    recentEl.textContent = outgoingText;
    audit("SENT", { conversationKey, dedupeKey, intent: decision.intent, greeted: shouldGreet });
    await markAnalyticsSent(analyticsEventId);
    setStatus(`${statusLabel}，已自动发送`);
    return true;
  }

  async function handleService(event, message, product, conversationKey, epoch) {
    await rulesReady;
    const health = dom.health(host);
    if (!autoSendEnabled || !initialScope || core.shop.scope(location.href) !== initialScope || health.key !== conversationKey) return;
    const revision = rulesRevision;
    const context = product ? contextStore.setProduct(conversationKey, product, {
      source: "customer_card", confidence: 1, shipping: extractShipping(message), courier: extractCourier(message)
    }) : currentContext(conversationKey, message);
    let intent = dialogue.intent(message, event.kind, conversationKey, context?.product?.id);
    if (intent === "unknown" && /https?:\/\//.test(message) && catalogTools.findProduct(products, message)) intent = "product_link";
    const previousTurns = brainMemory.history(conversationKey, context?.product?.id);
    brainMemory.append(conversationKey, context?.product?.id, "customer", message);
    if (messageEpochs.get(conversationKey) !== epoch) return;
    const baseline = core.service.assess(message, context, shopStore.rules, event, health, intent, previousTurns);
    const persisted = await shopStore.getHandoff(conversationKey);
    if (persisted?.status === "pending") escalationManager.pause(conversationKey, persisted.reason);
    const existing = escalationManager.get(conversationKey);
    let result = baseline;
    if (!existing.paused) {
      result = await core.brain.resolve({ message, context, rules: shopStore.rules, event, health, baseline,
        history: previousTurns, request: payload => chrome.runtime.sendMessage({ type: "YUSHU_BRAIN_PLAN", payload }) });
    }
    if (!autoSendEnabled || revision !== rulesRevision || messageEpochs.get(conversationKey) !== epoch || dom.conversationIdentity(host).key !== conversationKey || core.shop.scope(location.href) !== initialScope) return;
    const { decision, evidence } = result;
    if (existing.paused) Object.assign(decision, { action: "human", allowed: false, reason: existing.reason });
    if (decision.reason.startsWith("missing_fact_") || decision.reason === "missing_courier" || decision.reason === "missing_shipping_promise") {
      Object.assign(decision, { action: "human", allowed: false });
    }
    const state = existing.paused ? existing : escalationManager.record(conversationKey, decision);
    if (state.paused) Object.assign(decision, { action: "human", allowed: false, reason: state.reason });
    dialogue.remember(conversationKey, intent, context?.product?.id);
    const record = await captureAnalytics({ event, intent, decision, context, conversationKey, message, domHealth: health,
      handoffReason: state.paused ? state.reason : null });
    let outcome = "未发送";
    if (state.paused) {
      const fresh = !existing.paused && persisted?.status !== "pending";
      await shopStore.enqueue(conversationKey, { intent, reason: decision.reason,
        productName: context?.product?.name,
        suggestion: `核实${core.service.LABELS[intent] || "顾客问题"}；补充商品或店铺规则后再恢复接待` });
      outcome = "待人工核实";
      updateConversationStateUi(conversationKey);
      setStatus("已加入人工接管队列，当前会话暂停自动回复");
      if (fresh && shopStore.rules.mode === "managed" && health.healthy) {
        const sent = await sendReply({ text: core.service.acknowledgement(intent),
          dedupeKey: `${conversationKey}|handoff`, statusLabel: "已承接，等待人工处理",
          decision: { allowed: true, intent: "handoff_ack" }, conversationKey,
          productId: context?.product?.id, handoffAck: true, revision, epoch });
        if (sent) outcome = "已发送承接语，待人工核实";
      }
    } else if (decision.allowed && result.text) {
      recentEl.textContent = dialogue.style(result.text, conversationKey, context?.product?.id, shopStore.rules);
      if (core.service.automation(shopStore.rules.mode, decision) === "draft") {
        outcome = "建议回复，未发送";
        setStatus("建议已生成，可在运行记录查看并复制；当前模式不发送");
      } else {
        const sent = await sendReply({ text: result.text,
          dedupeKey: intent === "product_link" ? `${conversationKey}|product|${context?.product?.id}`
            : `${conversationKey}|${intent}|${context?.product?.id || ""}|${message.replace(/\s+/g, "").slice(0, 120)}`,
          statusLabel: "已回答基础问题", decision, conversationKey, analyticsEventId: record?.id,
          productId: context?.product?.id, revision, epoch });
        outcome = sent ? "已自动发送" : "发送已拦截或未确认";
      }
    } else setStatus(describeBlocked(decision.reason));
    evidence.decision = decision.reason;
    serviceCenter.add({ intent, evidence, text: result.text, outcome, brain: result.brain });
    audit("SERVICE_DECISION", { intent, reason: decision.reason, mode: shopStore.rules.mode, outcome });
  }


  function processElement(element) {
    if (!dom.isElement(element) || host.contains(element) || seenNodes.has(element)) return;
    seenNodes.add(element);
    const sourceText = dom.sourceFromElement(element);
    const product = catalogTools.findProduct(products, sourceText);
    const event = eventParser.classify(element, sourceText, product);
    audit("EVENT", { kind: event.kind, sender: event.sender, confidence: event.confidence, reason: event.reason });

    if (event.blocked) {
      captureAnalytics({
        event,
        intent: null,
        decision: { action: "block", allowed: false, reason: event.reason || "blocked_event", intent: null },
        context: null,
        conversationKey: dom.conversationIdentity(host).key,
        message: sourceText,
        domHealth
      });
      if (event.sender === "system") setStatus(describeBlocked(event.reason));
      return;
    }
    if (event.kind === "product_card" && product) {
      const conversationKey = dom.conversationIdentity(host).key;
      const epoch = (messageEpochs.get(conversationKey) || 0) + 1;
      messageEpochs.set(conversationKey, epoch);
      sendQueue = sendQueue.then(() => handleService(event, sourceText, product, conversationKey, epoch)).catch(error => {
        audit("ERROR", { stage: "product", message: String(error) });
        setStatus("商品回复遇到问题，本条未发送");
      });
      return;
    }
    if (event.kind === "customer_text") {
      const message = (event.card ? event.card.textContent : element.textContent || "").trim();
      if (!message || message.length > 300) return;
      const conversationKey = dom.conversationIdentity(host).key;
      const epoch = (messageEpochs.get(conversationKey) || 0) + 1;
      messageEpochs.set(conversationKey, epoch);
      sendQueue = sendQueue.then(() => handleService(event, message, null, conversationKey, epoch)).catch(error => {
        audit("ERROR", { stage: "text", message: String(error) });
        setStatus("基础问题回复遇到问题，本条未发送");
      });
    }
  }

  function collectMessageContainers(nodes) {
    const containers = new Set();
    for (const node of nodes) {
      if (!dom.isElement(node) || host.contains(node)) continue;
      for (const selector of [dom.SELECTORS.incoming, dom.SELECTORS.productCard]) {
        if (node.matches(selector)) containers.add(node);
        const parent = node.closest(selector);
        if (parent && !host.contains(parent)) containers.add(parent);
        node.querySelectorAll(selector).forEach(element => containers.add(element));
      }
    }
    return Array.from(containers);
  }

  root.querySelector(".collapse").addEventListener("click", () => panel.classList.toggle("collapsed"));
  pauseEl.addEventListener("click", async () => {
    autoSendEnabled = !autoSendEnabled;
    await chrome.storage.local.set({ [AUTO_SEND_STORAGE_KEY]: autoSendEnabled });
    updateModeUi();
    setStatus(autoSendEnabled ? "自动发送已开启，等待顾客新消息" : "自动发送已暂停");
    audit(autoSendEnabled ? "AUTO_SEND_ENABLED" : "AUTO_SEND_PAUSED");
  });

  resumeEl.addEventListener("click", async () => {
    const conversationKey = dom.conversationIdentity(host).key;
    await shopStore.resolve(conversationKey);
    escalationManager.resume(conversationKey);
    updateConversationStateUi(conversationKey);
    audit("HANDOFF_CLEARED", { conversationKey });
    setStatus("当前会话已恢复自动接待，等待顾客新消息");
  });

  new MutationObserver(mutations => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (dom.isElement(node)) pendingNodes.push(node);
      }
    }
    clearTimeout(processTimer);
    processTimer = window.setTimeout(() => {
      if (refreshConversationBoundary()) {
        pendingNodes.splice(0);
        return;
      }
      const batch = collectMessageContainers(pendingNodes.splice(0));
      if (!armed) {
        batch.forEach(element => seenNodes.add(element));
        return;
      }
      if (batch.length > 12) {
        batch.forEach(element => seenNodes.add(element));
        audit("HISTORY_BATCH_SKIPPED", { count: batch.length });
        setStatus("检测到页面批量刷新，已跳过历史消息");
        return;
      }
      batch.forEach(processElement);
    }, 500);
  }).observe(document.documentElement, { childList: true, subtree: true });

  window.setInterval(() => {
    const latest = dom.health(host);
    const changed = latest.healthy !== domHealth.healthy || latest.reason !== domHealth.reason;
    domHealth = latest;
    updateHealthUi(latest);
    updateConversationStateUi(latest.key);
    if (changed) {
      audit("DOM_HEALTH", { healthy: latest.healthy, reason: latest.reason });
      recordAnalyticsHealth(latest);
    }
    if (!latest.healthy && armed) setStatus(`自动发送已保护性暂停：${latest.reason}`);
  }, 4000);

  Promise.all([
    fetch(chrome.runtime.getURL("assets/product-catalog.psv")).then(response => {
      if (!response.ok) throw new Error(`catalog_http_${response.status}`);
      return response.text();
    }),
    chrome.storage.local.get({ [AUTO_SEND_STORAGE_KEY]: true }),
    shopStore.load()
  ]).then(async ([catalogText, settings]) => {
    products = catalogTools.parse(catalogText);
    if (!products.length) throw new Error("empty_catalog");
    // 示例目录不属于任何真实店铺；接入自家商品目录后，在 core/shop-store.js 填入店铺的飞鸽 selfId，此处只为该店铺加载目录。
    if (core.shop.ORIGINAL_ACCOUNT && initialScope !== `douyin:${core.shop.ORIGINAL_ACCOUNT}`) products = [];
    autoSendEnabled = settings[AUTO_SEND_STORAGE_KEY] !== false;
    updateModeUi();
    markExistingHistory();
    activeConversationKey = dom.conversationIdentity(host).key;
    const handoff = await shopStore.getHandoff(activeConversationKey);
    await shopStore.queue();
    if (handoff?.status === "pending") escalationManager.pause(activeConversationKey, handoff.reason);
    updateConversationStateUi(activeConversationKey);
    domHealth = dom.health(host);
    updateHealthUi(domHealth);
    recordAnalyticsHealth(domHealth);
    setStatus("正在建立新消息水位线，历史消息不会自动回复");
    audit("INITIALIZED", { products: products.length, conversationKey: activeConversationKey });
    scheduleArming("扩展启动");
  }).catch(error => {
    armed = false;
    audit("INITIALIZATION_FAILED", { message: String(error) });
    setStatus("商品资料载入失败，自动发送已停止，请重新加载扩展");
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes["yushu.brain.settings"]) { rulesRevision += 1; brainMemory.clear(); }
    if (changes[shopStore.rulesKey]) {
      rulesRevision += 1;
      rulesReady = shopStore.load().then(updateModeUi).catch(() => { autoSendEnabled = false; updateModeUi(); });
    }
    if (changes[AUTO_SEND_STORAGE_KEY]) {
      autoSendEnabled = changes[AUTO_SEND_STORAGE_KEY].newValue !== false;
      updateModeUi();
    }
    if (Object.keys(changes).some(key => key.startsWith(shopStore.queuePrefix))) {
      const key = dom.conversationIdentity(host).key;
      shopStore.getHandoff(key).then(row => {
        if (row?.status === "pending") escalationManager.pause(key, row.reason);
        else if (row?.status === "resolved") escalationManager.resume(key);
        updateConversationStateUi();
      });
    }
  });
})();
