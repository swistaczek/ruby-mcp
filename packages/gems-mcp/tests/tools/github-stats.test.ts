import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { GitHubStatsTool } from '../../src/tools/github-stats.js';
import { RubyGemsClient } from '../../src/api/client.js';
import { GitHubFetcher } from '../../src/github/fetcher.js';
import { GitHubCache } from '../../src/github/cache.js';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { server } from '../setup.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load fixtures
const rubyProgressbarRepo = JSON.parse(
  readFileSync(join(__dirname, '../fixtures/github/ruby-progressbar-repository.json'), 'utf8')
);

const rateLimitResponse = JSON.parse(
  readFileSync(join(__dirname, '../fixtures/github/rate-limit.json'), 'utf8')
);

// Mock gem response with GitHub URL
const mockGemWithGitHub = {
  name: 'ruby-progressbar',
  downloads: 100000000,
  version: '1.13.0',
  version_created_at: '2023-05-30T20:51:19.000Z',
  version_downloads: 1000000,
  platform: 'ruby',
  authors: 'jfelchner',
  info: 'Ruby/ProgressBar is a text progress bar library for Ruby.',
  licenses: ['MIT'],
  metadata: {},
  yanked: false,
  sha: 'abc123',
  project_uri: 'https://rubygems.org/gems/ruby-progressbar',
  gem_uri: 'https://rubygems.org/downloads/ruby-progressbar-1.13.0.gem',
  homepage_uri: 'https://github.com/jfelchner/ruby-progressbar',
  source_code_uri: 'https://github.com/jfelchner/ruby-progressbar',
  dependencies: {
    development: [],
    runtime: []
  }
};

// Mock gem response without GitHub URL
const mockGemWithoutGitHub = {
  ...mockGemWithGitHub,
  name: 'some-gem',
  source_code_uri: undefined,
  homepage_uri: 'https://example.com'
};

// Mock gem response with non-GitHub URL
const mockGemWithNonGitHub = {
  ...mockGemWithGitHub,
  name: 'another-gem',
  source_code_uri: 'https://gitlab.com/user/repo'
};

describe('GitHubStatsTool', () => {
  let tool: GitHubStatsTool;
  let client: RubyGemsClient;
  let cache: GitHubCache;
  let fetcher: GitHubFetcher;

  beforeEach(() => {
    // Setup MSW handlers for this test
    server.use(
      // Mock RubyGems API
      http.get('https://rubygems.org/api/v1/gems/:gem_name.json', ({ params }) => {
        const gemName = params.gem_name as string;

        if (gemName === 'ruby-progressbar') {
          return HttpResponse.json(mockGemWithGitHub);
        } else if (gemName === 'some-gem') {
          return HttpResponse.json(mockGemWithoutGitHub);
        } else if (gemName === 'another-gem') {
          return HttpResponse.json(mockGemWithNonGitHub);
        } else if (gemName === 'nonexistent') {
          return new HttpResponse(null, { status: 404 });
        }

        return new HttpResponse(null, { status: 404 });
      }),

      // Mock GitHub API
      http.get('https://api.github.com/repos/:owner/:repo', ({ params }) => {
        const { owner, repo } = params;

        if (owner === 'jfelchner' && repo === 'ruby-progressbar') {
          return HttpResponse.json(rubyProgressbarRepo);
        }

        return new HttpResponse(null, { status: 404 });
      }),

      // Mock GitHub rate limit API
      http.get('https://api.github.com/rate_limit', () => {
        return HttpResponse.json(rateLimitResponse);
      })
    );

    // Initialize components
    client = new RubyGemsClient({
      userAgent: 'test-client',
      cacheEnabled: false
    });

    cache = new GitHubCache();
    fetcher = new GitHubFetcher();

    tool = new GitHubStatsTool({
      client,
      cache,
      fetcher
    });
  });

  afterEach(() => {
    cache.clear();
    // Server handlers will be reset by the global setup
  });

  describe('execute', () => {
    it('should fetch GitHub stats for a gem with GitHub repository', async () => {
      const result = await tool.execute({
        gem_name: 'ruby-progressbar'
      });

      expect(result.isError).toBeUndefined();
      expect(result.content).toHaveLength(1);
      expect(result.content[0].type).toBe('text');

      const text = result.content[0].text as string;
      expect(text).toContain('GitHub Stats for ruby-progressbar');
      expect(text).toContain('⭐ 1,582');
      expect(text).toContain('🍴 89');
      expect(text).toContain('👀 24');
      expect(text).toContain('🐛 12');
      expect(text).toContain('https://github.com/jfelchner/ruby-progressbar');
    });

    it('should include additional details when requested', async () => {
      const result = await tool.execute({
        gem_name: 'ruby-progressbar',
        include_details: true
      });

      expect(result.isError).toBeUndefined();
      const text = result.content[0].text as string;

      expect(text).toContain('Additional Details');
      expect(text).toContain('**Language:** Ruby');
      expect(text).toContain('**Created:**');
      expect(text).toContain('**Last Updated:**');
      expect(text).toContain('**License:** MIT License');
      expect(text).toContain('**Default Branch:** master');
      expect(text).toContain('**Topics:**');
      expect(text).toContain('ruby');
      expect(text).toContain('progress-bar');
    });

    it('should handle gem without GitHub repository', async () => {
      const result = await tool.execute({
        gem_name: 'some-gem'
      });

      expect(result.isError).toBeUndefined();
      const text = result.content[0].text as string;

      expect(text).toContain('GitHub Stats for some-gem');
      expect(text).toContain('No GitHub repository URL provided');
      expect(text).toContain('https://example.com');
    });

    it('should handle gem with non-GitHub repository', async () => {
      const result = await tool.execute({
        gem_name: 'another-gem'
      });

      expect(result.isError).toBeUndefined();
      const text = result.content[0].text as string;

      expect(text).toContain('Repository Stats for another-gem');
      expect(text).toContain('https://gitlab.com/user/repo');
      expect(text).toContain('not hosted on GitHub');
    });

    it('should handle nonexistent gem', async () => {
      const result = await tool.execute({
        gem_name: 'nonexistent'
      });

      expect(result.isError).toBe(true);
      const text = result.content[0].text as string;
      expect(text).toContain('Error getting gem details');
    });

    it('should validate input parameters', async () => {
      const result = await tool.execute({
        gem_name: '',
        include_details: true
      });

      expect(result.isError).toBe(true);
      const text = result.content[0].text as string;
      expect(text).toContain('Error:');
    });

    it('should handle GitHub API rate limiting', async () => {
      // Override rate limit response to show exhausted limit
      server.use(
        http.get('https://api.github.com/repos/:owner/:repo', () => {
          return new HttpResponse(null, {
            status: 403,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': '1700000000'
            }
          });
        })
      );

      const result = await tool.execute({
        gem_name: 'ruby-progressbar'
      });

      expect(result.isError).toBe(true);
      const text = result.content[0].text as string;
      expect(text).toContain('rate limit exceeded');
    });

    it('should handle GitHub repository not found', async () => {
      server.use(
        http.get('https://api.github.com/repos/:owner/:repo', () => {
          return new HttpResponse(null, { status: 404 });
        })
      );

      const result = await tool.execute({
        gem_name: 'ruby-progressbar'
      });

      expect(result.isError).toBe(true);
      const text = result.content[0].text as string;
      expect(text).toContain('repository not found');
    });

    it('should use cached data when available', async () => {
      // First call - fetches from API
      const result1 = await tool.execute({
        gem_name: 'ruby-progressbar'
      });
      expect(result1.isError).toBeUndefined();

      // Mock API to return error
      server.use(
        http.get('https://api.github.com/repos/:owner/:repo', () => {
          return new HttpResponse(null, { status: 500 });
        })
      );

      // Second call - should use cache
      const result2 = await tool.execute({
        gem_name: 'ruby-progressbar'
      });
      expect(result2.isError).toBeUndefined();

      const text = result2.content[0].text as string;
      expect(text).toContain('⭐ 1,582');
    });

    it('should clear cache when requested', () => {
      // Add some data to cache
      cache.setRepository('owner', 'repo', rubyProgressbarRepo as any);
      expect(cache.hasRepository('owner', 'repo')).toBe(true);

      // Clear cache
      tool.clearCache();
      expect(cache.hasRepository('owner', 'repo')).toBe(false);
    });

    it('should get cache statistics', () => {
      // Add some data to cache
      cache.setRepository('owner1', 'repo1', rubyProgressbarRepo as any);
      cache.setRepository('owner2', 'repo2', rubyProgressbarRepo as any);

      const stats = tool.getCacheStats();
      expect(stats.size).toBe(2);
      expect(stats.repositories).toContain('owner1/repo1');
      expect(stats.repositories).toContain('owner2/repo2');
    });
  });

  describe('GitHubFetcher URL parsing', () => {
    it('should parse standard GitHub URLs', () => {
      const testCases = [
        { url: 'https://github.com/user/repo', expected: { owner: 'user', repo: 'repo' } },
        { url: 'https://github.com/user/repo.git', expected: { owner: 'user', repo: 'repo' } },
        { url: 'https://www.github.com/user/repo', expected: { owner: 'user', repo: 'repo' } },
        { url: 'git://github.com/user/repo.git', expected: { owner: 'user', repo: 'repo' } },
        { url: 'git@github.com:user/repo.git', expected: { owner: 'user', repo: 'repo' } },
        { url: 'https://github.com/user/repo/tree/main', expected: { owner: 'user', repo: 'repo' } },
      ];

      for (const { url, expected } of testCases) {
        const result = fetcher.parseGitHubUrl(url);
        expect(result).toEqual(expected);
      }
    });

    it('should return null for non-GitHub URLs', () => {
      const testCases = [
        'https://gitlab.com/user/repo',
        'https://bitbucket.org/user/repo',
        'https://example.com/something',
        'not-a-url',
        '',
      ];

      for (const url of testCases) {
        const result = fetcher.parseGitHubUrl(url);
        expect(result).toBeNull();
      }
    });
  });

  describe('GitHubCache', () => {
    it('should store and retrieve repository data', () => {
      cache.setRepository('owner', 'repo', rubyProgressbarRepo as any);
      const retrieved = cache.getRepository('owner', 'repo');

      expect(retrieved).toBeDefined();
      expect(retrieved?.stargazers_count).toBe(1582);
    });

    it('should handle cache expiration', async () => {
      // Set cache with 1ms TTL
      cache.setRepository('owner', 'repo', rubyProgressbarRepo as any, 1);

      // Should be available immediately
      expect(cache.hasRepository('owner', 'repo')).toBe(true);

      // Wait for expiration
      await new Promise(resolve => setTimeout(resolve, 10));

      // Should be expired
      expect(cache.hasRepository('owner', 'repo')).toBe(false);
    });

    it('should prune expired entries', async () => {
      // Add entries with different TTLs
      cache.setRepository('owner1', 'repo1', rubyProgressbarRepo as any, 1);
      cache.setRepository('owner2', 'repo2', rubyProgressbarRepo as any, 10000);

      // Wait for first to expire
      await new Promise(resolve => setTimeout(resolve, 10));

      // Prune expired
      const pruned = cache.pruneExpired();
      expect(pruned).toBe(1);

      // Check remaining
      expect(cache.hasRepository('owner1', 'repo1')).toBe(false);
      expect(cache.hasRepository('owner2', 'repo2')).toBe(true);
    });

    it('should get remaining TTL', () => {
      cache.setRepository('owner', 'repo', rubyProgressbarRepo as any, 60000);

      const remaining = cache.getRemainingTtl('owner', 'repo');
      expect(remaining).toBeDefined();
      expect(remaining).toBeGreaterThan(50000);
      expect(remaining).toBeLessThanOrEqual(60000);
    });
  });
});