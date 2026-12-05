(() => {
  "use strict";

  const core = globalThis.__DCSA_CORE__ ||= {};
  const STORAGE_KEY = "douyinCustomerServiceAnalyticsV1";
  const DEFAULT_RETENTION_DAYS = 30;
  const MAX_EVENTS = 6000;

  function emptyDataset() {
    return {
      schemaVersion: 1,
      retentionDays: DEFAULT_RETENTION_DAYS,
      events: [],
      meta: {
        firstCapturedAt: null,
        lastCapturedAt: null,
        domHealth: { healthy: false, reason: "暂无数据", checkedAt: 0 }
      }
    };
  }

  function mergeObject(base, patch) {
    const result = { ...(base || {}) };
    for (const [key, value] of Object.entries(patch || {})) {
      result[key] = value && typeof value === "object" && !Array.isArray(value)
        ? mergeObject(result[key], value) : value;
    }
    return result;
  }

  class AnalyticsStore {
    constructor(storageArea = globalThis.chrome?.storage?.local, options = {}) {
      if (!storageArea) throw new Error("analytics_storage_unavailable");
      this.storage = storageArea;
      this.retentionDays = options.retentionDays || DEFAULT_RETENTION_DAYS;
      this.maxEvents = options.maxEvents || MAX_EVENTS;
      this.queue = Promise.resolve();
    }

    async read() {
      const result = await this.storage.get({ [STORAGE_KEY]: emptyDataset() });
      return mergeObject(emptyDataset(), result[STORAGE_KEY] || {});
    }

    prune(dataset, now = Date.now()) {
      const retentionDays = dataset.retentionDays || this.retentionDays;
      const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
      dataset.events = (dataset.events || [])
        .filter(event => Number(event.timestamp) >= cutoff)
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-this.maxEvents);
      dataset.retentionDays = retentionDays;
      return dataset;
    }

    mutate(mutator) {
      const operation = this.queue.then(async () => {
        const dataset = this.prune(await this.read());
        const result = await mutator(dataset);
        await this.storage.set({ [STORAGE_KEY]: dataset });
        return result;
      });
      this.queue = operation.catch(() => {});
      return operation;
    }

    append(event) {
      return this.mutate(dataset => {
        const existing = dataset.events.find(item => item.id === event.id);
        if (existing) return { stored: false, event: existing };
        dataset.events.push(event);
        dataset.meta.firstCapturedAt ||= event.timestamp;
        dataset.meta.lastCapturedAt = Math.max(dataset.meta.lastCapturedAt || 0, event.timestamp);
        this.prune(dataset, Date.now());
        return { stored: true, event };
      });
    }

    update(eventId, patch) {
      if (!eventId) return Promise.resolve(null);
      return this.mutate(dataset => {
        const index = dataset.events.findIndex(event => event.id === eventId);
        if (index < 0) return null;
        dataset.events[index] = mergeObject(dataset.events[index], patch);
        return dataset.events[index];
      });
    }

    setDomHealth(health) {
      return this.mutate(dataset => {
        dataset.meta.domHealth = {
          healthy: Boolean(health?.healthy),
          reason: health?.reason || "未知",
          checkedAt: Date.now()
        };
        return dataset.meta.domHealth;
      });
    }

    async snapshot() {
      await this.queue;
      return this.prune(await this.read());
    }

    clear() {
      return this.mutate(dataset => {
        Object.assign(dataset, emptyDataset());
        return true;
      });
    }
  }

  core.analyticsStore = {
    AnalyticsStore, STORAGE_KEY, DEFAULT_RETENTION_DAYS, MAX_EVENTS, emptyDataset, mergeObject
  };
})();
