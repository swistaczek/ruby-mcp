/**
 * GitHub API fetcher for retrieving repository information and statistics
 */

export interface GitHubFetchOptions {
  timeout?: number;
  userAgent?: string;
  authToken?: string;
}

export interface GitHubRepository {
  full_name: string;
  description?: string;
  html_url: string;
  stargazers_count: number;
  forks_count: number;
  watchers_count: number;
  open_issues_count: number;
  language?: string;
  created_at: string;
  updated_at: string;
  pushed_at: string;
  license?: {
    name: string;
    spdx_id: string;
  };
  topics?: string[];
  homepage?: string;
  size: number;
  default_branch: string;
  private: boolean;
  archived: boolean;
  disabled: boolean;
}

export interface GitHubFetchResult {
  repository: GitHubRepository;
  owner: string;
  repo: string;
  url: string;
}

export class GitHubFetcher {
  private timeout: number;
  private userAgent: string;
  private authToken?: string;

  constructor(options: GitHubFetchOptions = {}) {
    this.timeout = options.timeout ?? 10000;
    this.userAgent = options.userAgent ?? '@ruby-mcp/gems-mcp/0.1.0';
    this.authToken = options.authToken;
  }

  /**
   * Parse GitHub URL to extract owner and repository name
   */
  parseGitHubUrl(url: string): { owner: string; repo: string } | null {
    try {
      const urlObj = new URL(url);

      // Handle various GitHub URL formats
      if (urlObj.hostname === 'github.com' || urlObj.hostname === 'www.github.com') {
        const pathParts = urlObj.pathname.split('/').filter(p => p);

        if (pathParts.length >= 2) {
          const owner = pathParts[0];
          let repo = pathParts[1];

          // Remove .git extension if present
          if (repo.endsWith('.git')) {
            repo = repo.slice(0, -4);
          }

          return { owner, repo };
        }
      }

      // Handle git:// URLs
      if (url.startsWith('git://github.com/')) {
        const match = url.match(/git:\/\/github\.com\/([^/]+)\/([^/.]+)/);
        if (match) {
          return { owner: match[1], repo: match[2] };
        }
      }

      // Handle git@ SSH URLs
      if (url.includes('git@github.com:')) {
        const match = url.match(/git@github\.com:([^/]+)\/([^/.]+)/);
        if (match) {
          return { owner: match[1], repo: match[2] };
        }
      }

      return null;
    } catch {
      // URL parsing failed, try regex patterns
      const patterns = [
        /github\.com[/:]([^/]+)\/([^/.]+)/,
        /git:\/\/github\.com\/([^/]+)\/([^/.]+)/,
        /git@github\.com:([^/]+)\/([^/.]+)/,
      ];

      for (const pattern of patterns) {
        const match = url.match(pattern);
        if (match) {
          return { owner: match[1], repo: match[2] };
        }
      }

      return null;
    }
  }

  /**
   * Fetch repository information from GitHub API
   */
  async fetchRepository(owner: string, repo: string): Promise<GitHubFetchResult> {
    const apiUrl = `https://api.github.com/repos/${owner}/${repo}`;

    const headers: Record<string, string> = {
      'Accept': 'application/vnd.github+json',
      'User-Agent': this.userAgent,
      'X-GitHub-Api-Version': '2022-11-28',
    };

    // Add authentication if token is provided
    if (this.authToken) {
      headers['Authorization'] = `Bearer ${this.authToken}`;
    }

    const response = await this.makeRequest(apiUrl, headers);

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(`Repository not found: ${owner}/${repo}`);
      }
      if (response.status === 403) {
        const rateLimitRemaining = response.headers.get('x-ratelimit-remaining');
        if (rateLimitRemaining === '0') {
          const resetTime = response.headers.get('x-ratelimit-reset');
          const resetDate = resetTime ? new Date(parseInt(resetTime) * 1000) : new Date();
          throw new Error(`GitHub API rate limit exceeded. Resets at ${resetDate.toISOString()}`);
        }
        throw new Error(`Access denied to repository: ${owner}/${repo}`);
      }
      throw new Error(`Failed to fetch repository: ${response.status} ${response.statusText}`);
    }

    const data = await response.json() as GitHubRepository;

    return {
      repository: data,
      owner,
      repo,
      url: data.html_url,
    };
  }

  /**
   * Fetch repository stats from a gem's source code URL
   */
  async fetchFromUrl(url: string): Promise<GitHubFetchResult | null> {
    const parsed = this.parseGitHubUrl(url);

    if (!parsed) {
      return null;
    }

    return this.fetchRepository(parsed.owner, parsed.repo);
  }

  /**
   * Make HTTP request with timeout and headers
   */
  private async makeRequest(url: string, headers: Record<string, string>): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      return response;
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof Error) {
        if (error.name === 'AbortError') {
          throw new Error(`Request timeout after ${this.timeout}ms`);
        }
      }
      throw error;
    }
  }

  /**
   * Get rate limit status
   */
  async getRateLimitStatus(): Promise<{
    limit: number;
    remaining: number;
    reset: Date;
    used: number;
  }> {
    const apiUrl = 'https://api.github.com/rate_limit';

    const headers: Record<string, string> = {
      'Accept': 'application/vnd.github+json',
      'User-Agent': this.userAgent,
      'X-GitHub-Api-Version': '2022-11-28',
    };

    if (this.authToken) {
      headers['Authorization'] = `Bearer ${this.authToken}`;
    }

    const response = await this.makeRequest(apiUrl, headers);

    if (!response.ok) {
      throw new Error(`Failed to fetch rate limit: ${response.status}`);
    }

    const data = await response.json();
    const core = data.rate || data.resources?.core;

    return {
      limit: core.limit,
      remaining: core.remaining,
      reset: new Date(core.reset * 1000),
      used: core.used || (core.limit - core.remaining),
    };
  }
}