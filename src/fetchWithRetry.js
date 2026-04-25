'use strict';

const https = require('https');
const http = require('http');

class LRUCache {
  constructor(size) {
    this.size = size;
    this.cache = new Map();
  }

  get(key) {
    if (!this.cache.has(key)) return null;
    const entry = this.cache.get(key);
    if (Date.now() - entry.time > entry.ttl) {
      this.cache.delete(key);
      return null;
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  set(key, value, ttl) {
    if (this.cache.size >= this.size) {
      this.cache.delete(this.cache.keys().next().value);
    }
    this.cache.set(key, { value, time: Date.now(), ttl });
  }
}

const lru = new LRUCache(100);

async function fetchWithRetry(url, options = {}) {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelay = options.baseDelay ?? 200;
  const maxDelay = options.maxDelay ?? 5000;
  const cacheTTL = options.cacheTTL ?? 60000;
  const cacheSize = options.cacheSize ?? 100;

  if (lru.size !== cacheSize) lru.size = cacheSize;

  const cached = lru.get(url);
  if (cached) return cached;

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await new Promise((resolve, reject) => {
        const client = url.startsWith('https') ? https : http;
        client.get(url, { timeout: 5000 }, (res) => {
          let data = '';
          res.on('data', (chunk) => (data += chunk));
          res.on('end', () => {
            if (res.statusCode >= 200 && res.statusCode < 300) {
              try { resolve(JSON.parse(data)); } catch { resolve(data); }
            } else {
              reject(new Error(`HTTP ${res.statusCode}`));
            }
          });
        }).on('error', reject);
      });
      lru.set(url, result, cacheTTL);
      return result;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const delay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}

module.exports = { fetchWithRetry };
