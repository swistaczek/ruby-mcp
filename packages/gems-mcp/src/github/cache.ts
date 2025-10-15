/**
 * Cache for GitHub repository data with TTL support
 */

import type { GitHubRepository } from './fetcher.js';

interface CacheEntry {
  repository: GitHubRepository;
  timestamp: number;
  ttl: number;
}

export class GitHubCache {
  private cache: Map<string, CacheEntry> = new Map();
  private defaultTtl: number;

  constructor(defaultTtl: number = 24 * 60 * 60 * 1000) { // 24 hours default
    this.defaultTtl = defaultTtl;
  }

  /**
   * Generate cache key from owner and repo
   */
  private getCacheKey(owner: string, repo: string): string {
    return `${owner.toLowerCase()}/${repo.toLowerCase()}`;
  }

  /**
   * Get repository from cache if not expired
   */
  getRepository(owner: string, repo: string): GitHubRepository | null {
    const key = this.getCacheKey(owner, repo);
    const entry = this.cache.get(key);

    if (!entry) {
      return null;
    }

    // Check if cache entry has expired
    const now = Date.now();
    if (now - entry.timestamp > entry.ttl) {
      this.cache.delete(key);
      return null;
    }

    return entry.repository;
  }

  /**
   * Store repository in cache
   */
  setRepository(owner: string, repo: string, repository: GitHubRepository, ttl?: number): void {
    const key = this.getCacheKey(owner, repo);
    const effectiveTtl = ttl ?? this.defaultTtl;

    this.cache.set(key, {
      repository,
      timestamp: Date.now(),
      ttl: effectiveTtl,
    });
  }

  /**
   * Check if cache has non-expired entry
   */
  hasRepository(owner: string, repo: string): boolean {
    const repository = this.getRepository(owner, repo);
    return repository !== null;
  }

  /**
   * Clear specific entry from cache
   */
  deleteRepository(owner: string, repo: string): void {
    const key = this.getCacheKey(owner, repo);
    this.cache.delete(key);
  }

  /**
   * Clear all entries from cache
   */
  clear(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   */
  getStats(): {
    size: number;
    repositories: string[];
    oldestEntry: Date | null;
    newestEntry: Date | null;
  } {
    const repositories: string[] = [];
    let oldestTimestamp: number | null = null;
    let newestTimestamp: number | null = null;

    for (const [key, entry] of this.cache.entries()) {
      repositories.push(key);

      if (oldestTimestamp === null || entry.timestamp < oldestTimestamp) {
        oldestTimestamp = entry.timestamp;
      }

      if (newestTimestamp === null || entry.timestamp > newestTimestamp) {
        newestTimestamp = entry.timestamp;
      }
    }

    return {
      size: this.cache.size,
      repositories,
      oldestEntry: oldestTimestamp ? new Date(oldestTimestamp) : null,
      newestEntry: newestTimestamp ? new Date(newestTimestamp) : null,
    };
  }

  /**
   * Remove expired entries from cache
   */
  pruneExpired(): number {
    const now = Date.now();
    let pruned = 0;

    for (const [key, entry] of this.cache.entries()) {
      if (now - entry.timestamp > entry.ttl) {
        this.cache.delete(key);
        pruned++;
      }
    }

    return pruned;
  }

  /**
   * Get remaining TTL for a cached entry
   */
  getRemainingTtl(owner: string, repo: string): number | null {
    const key = this.getCacheKey(owner, repo);
    const entry = this.cache.get(key);

    if (!entry) {
      return null;
    }

    const elapsed = Date.now() - entry.timestamp;
    const remaining = entry.ttl - elapsed;

    return remaining > 0 ? remaining : 0;
  }
}