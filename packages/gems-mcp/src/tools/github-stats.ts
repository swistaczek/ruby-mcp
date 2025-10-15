/**
 * MCP tool for fetching GitHub repository statistics for Ruby gems
 */

import { RubyGemsClient } from '../api/client.js';
import { GitHubFetcher } from '../github/fetcher.js';
import { GitHubCache } from '../github/cache.js';
import { validateInput } from '../utils/validation.js';
import { GemGitHubStatsSchema, type GemGitHubStatsInput } from '../schemas.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

export interface GitHubStatsToolOptions {
  client: RubyGemsClient;
  cache?: GitHubCache;
  fetcher?: GitHubFetcher;
}

export class GitHubStatsTool {
  private client: RubyGemsClient;
  private cache: GitHubCache;
  private fetcher: GitHubFetcher;

  constructor(options: GitHubStatsToolOptions) {
    this.client = options.client;
    this.cache = options.cache || new GitHubCache();
    this.fetcher = options.fetcher || new GitHubFetcher();
  }

  async execute(args: unknown): Promise<CallToolResult> {
    // Validate input
    const validation = validateInput(GemGitHubStatsSchema, args);
    if (!validation.success) {
      return {
        content: [
          {
            type: 'text',
            text: `Error: ${validation.error}`,
          },
        ],
        isError: true,
      };
    }

    const { gem_name, include_details } = validation.data as GemGitHubStatsInput;

    try {
      // Get gem details to find source code URL
      const gemResponse = await this.client.getGemDetails(gem_name);

      if (!gemResponse.success) {
        return {
          content: [
            {
              type: 'text',
              text: `Error getting gem details: ${gemResponse.error}`,
            },
          ],
          isError: true,
        };
      }

      const gem = gemResponse.data;

      if (!gem.source_code_uri) {
        // Fallback message if no source code URL is provided
        let fallbackMessage = `# GitHub Stats for ${gem.name}\n\n`;
        fallbackMessage += `No GitHub repository URL provided for this gem.\n\n`;

        if (gem.homepage_uri) {
          fallbackMessage += `You may find more information at the project homepage:\n`;
          fallbackMessage += `${gem.homepage_uri}\n`;
        }

        return {
          content: [
            {
              type: 'text',
              text: fallbackMessage,
            },
          ],
        };
      }

      // Parse GitHub URL
      const parsed = this.fetcher.parseGitHubUrl(gem.source_code_uri);

      if (!parsed) {
        // Not a GitHub repository
        return {
          content: [
            {
              type: 'text',
              text: `# Repository Stats for ${gem.name}\n\n` +
                    `Repository URL: ${gem.source_code_uri}\n\n` +
                    `This gem's source code is not hosted on GitHub.\n` +
                    `GitHub statistics are only available for repositories hosted on github.com.`,
            },
          ],
        };
      }

      // Check cache first
      let repository = this.cache.getRepository(parsed.owner, parsed.repo);

      if (!repository) {
        // Fetch from GitHub API
        const fetchResult = await this.fetcher.fetchRepository(parsed.owner, parsed.repo);
        repository = fetchResult.repository;

        // Cache the result
        this.cache.setRepository(parsed.owner, parsed.repo, repository);
      }

      // Format the output
      let stats = `# GitHub Stats for ${gem.name}\n\n`;
      stats += `**Repository:** ${repository.html_url}\n`;
      stats += `**Stars:** ⭐ ${repository.stargazers_count.toLocaleString()}\n`;
      stats += `**Forks:** 🍴 ${repository.forks_count.toLocaleString()}\n`;
      stats += `**Watchers:** 👀 ${repository.watchers_count.toLocaleString()}\n`;
      stats += `**Open Issues:** 🐛 ${repository.open_issues_count.toLocaleString()}\n\n`;

      if (include_details) {
        stats += `## Additional Details\n\n`;

        if (repository.language) {
          stats += `**Language:** ${repository.language}\n`;
        }

        stats += `**Created:** ${new Date(repository.created_at).toLocaleDateString()}\n`;
        stats += `**Last Updated:** ${new Date(repository.updated_at).toLocaleDateString()}\n`;
        stats += `**Last Push:** ${new Date(repository.pushed_at).toLocaleDateString()}\n`;

        if (repository.license) {
          stats += `**License:** ${repository.license.name}\n`;
        }

        if (repository.size) {
          const sizeInMB = (repository.size / 1024).toFixed(2);
          stats += `**Size:** ${sizeInMB} MB\n`;
        }

        stats += `**Default Branch:** ${repository.default_branch}\n`;

        if (repository.archived) {
          stats += `**⚠️ This repository is archived**\n`;
        }

        if (repository.disabled) {
          stats += `**⚠️ This repository is disabled**\n`;
        }

        if (repository.topics && repository.topics.length > 0) {
          stats += `\n**Topics:** ${repository.topics.map(t => `\`${t}\``).join(', ')}\n`;
        }

        if (repository.description) {
          stats += `\n**Description:** ${repository.description}\n`;
        }

        if (repository.homepage && repository.homepage !== gem.homepage_uri) {
          stats += `\n**Repository Homepage:** ${repository.homepage}\n`;
        }
      }

      // Add gem information
      stats += `\n## Gem Information\n\n`;
      stats += `**Current Version:** ${gem.version}\n`;
      stats += `**Total Downloads:** ${gem.downloads.toLocaleString()}\n`;
      stats += `**RubyGems:** ${gem.project_uri}\n`;

      // Add rate limit info if we're getting close
      try {
        const rateLimit = await this.fetcher.getRateLimitStatus();
        if (rateLimit.remaining < 10) {
          stats += `\n---\n`;
          stats += `*⚠️ GitHub API rate limit: ${rateLimit.remaining}/${rateLimit.limit} requests remaining. `;
          stats += `Resets at ${rateLimit.reset.toLocaleTimeString()}*\n`;
        }
      } catch {
        // Ignore rate limit check errors
      }

      return {
        content: [
          {
            type: 'text',
            text: stats,
          },
        ],
      };

    } catch (error) {
      // Check if it's a known error type
      if (error instanceof Error) {
        if (error.message.includes('rate limit')) {
          return {
            content: [
              {
                type: 'text',
                text: `Error: ${error.message}\n\n` +
                      `Consider setting a GitHub token to increase rate limits.`,
              },
            ],
            isError: true,
          };
        }

        if (error.message.includes('not found')) {
          return {
            content: [
              {
                type: 'text',
                text: `Error: GitHub repository not found for ${gem_name}.\n` +
                      `The repository may have been moved, renamed, or made private.`,
              },
            ],
            isError: true,
          };
        }

        if (error.message.includes('timeout')) {
          return {
            content: [
              {
                type: 'text',
                text: `Error: Request timed out while fetching GitHub stats for ${gem_name}`,
              },
            ],
            isError: true,
          };
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: `Unexpected error while fetching GitHub stats: ${error instanceof Error ? error.message : 'Unknown error'}`,
          },
        ],
        isError: true,
      };
    }
  }

  /**
   * Clear the GitHub cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Get cache statistics
   */
  getCacheStats(): { size: number; repositories: string[] } {
    const stats = this.cache.getStats();
    return {
      size: stats.size,
      repositories: stats.repositories,
    };
  }
}