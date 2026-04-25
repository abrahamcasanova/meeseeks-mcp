import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { MeeseeksSDK, BedrockAdapter } from '@meeseeks-sdk/core';
import { homedir } from 'os';
import { join } from 'path';
import { z } from 'zod/v4';

const server = new McpServer({
  name: 'meeseeks',
  version: '0.1.0',
});

// Singleton SDK — shared across all tool calls, memory persists in ~/.meeseeks/memory.db
let _sdk: MeeseeksSDK | null = null;

function getSdk(): MeeseeksSDK {
  if (!_sdk) {
    _sdk = new MeeseeksSDK({
      adapter: new BedrockAdapter({
        region: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? 'us-east-2',
      }),
      storage: join(homedir(), '.meeseeks', 'memory.db'),
    });
  }
  return _sdk;
}

server.registerTool(
  'quality_gate',
  {
    description: [
      'Generate and verify code using a quality gate.',
      'Executes generated code in a Node.js sandbox, scores it 0-10, and retries until score >= minScore.',
      'Learns from previous runs — proven strategies are injected into subsequent calls for the same task.',
      'Use this when writing NEW isolated functions or utilities.',
      'Harness auto-detected from task if not specified.',
    ].join(' '),
    inputSchema: {
      task: z.string().describe('What to build — be specific about the function name, inputs, outputs, and export format'),
      mode: z.enum(['fast', 'balanced', 'quality']).default('fast').describe('fast=1 iter (default), balanced=3 iters, quality=5 iters'),
      harness: z.string().optional().describe('Plugin id: js-api | js-lrucache | js-ratelimiter | js-circuitbreaker | js-promisepool | js-tictactoe | js-maze | js-sudoku | js-wordle | free. Auto-detected if omitted.'),
      projectContext: z.string().optional().describe('Stack description for the judge, e.g. "TypeScript + Express + PostgreSQL"'),
      minScore: z.number().min(1).max(10).default(8).describe('Stop when score >= this value (default: 8)'),
    },
  },
  async ({ task, mode, harness, projectContext, minScore }) => {
    try {
      const sdk = getSdk();

      const result = await sdk.run({
        task,
        mode,
        harness,
        projectContext,
        minScore,
        onIteration: ({ iteration, score, evalResult }) => {
          process.stderr.write(`[meeseeks] iter ${iteration}: score=${score}/10 env=${evalResult.env}\n`);
        },
      });

      const summary = [
        `Score: ${result.score}/10`,
        `Passed: ${result.passed}`,
        `Iterations: ${result.iterations}`,
        result.passed ? '' : `⚠ Did not reach minScore=${minScore} — returning best attempt`,
      ].filter(Boolean).join('\n');

      return {
        content: [
          {
            type: 'text' as const,
            text: result.passed
              ? `${summary}\n\n\`\`\`javascript\n${result.code ?? ''}\n\`\`\``
              : `${summary}\n\nBest code (score ${result.score}/10):\n\`\`\`javascript\n${result.code ?? ''}\n\`\`\``,
          },
        ],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        content: [{ type: 'text' as const, text: `Error: ${message}` }],
        isError: true,
      };
    }
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('[meeseeks-mcp] ready\n');
}

main().catch(err => {
  process.stderr.write(`[meeseeks-mcp] fatal: ${err.message}\n`);
  process.exit(1);
});
