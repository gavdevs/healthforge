// P15 (review finding 4): the contract doc must not drift from the table.
// docs/mcp-write-contract.md claims to render TOOL_CONTRACTS /
// BRIDGE_TOOL_CONTRACTS; this test parses its markdown tables and asserts
// every cell matches the shared rows — a table edit in one place without the
// other fails here.

import { readFileSync } from 'node:fs';

import {
  BRIDGE_TOOL_CONTRACTS,
  TOOL_CONTRACTS,
  type ToolContractRow,
} from '@healthforge/shared/schemas';
import { describe, expect, it } from 'vitest';

const DOC = new URL('../../../docs/mcp-write-contract.md', import.meta.url).pathname;

interface DocRow {
  tool: string;
  effectClass: string;
  confirmation: string;
  retry: string;
  neverDoes: string;
}

/** Parse the markdown table rows under each "### / ##" section heading. */
function parseTables(doc: string): Map<string, DocRow[]> {
  const bySection = new Map<string, DocRow[]>();
  let section = '';
  for (const line of doc.split('\n')) {
    if (line.startsWith('## ') || line.startsWith('### ')) {
      section = line.replace(/^#+ /, '');
      continue;
    }
    if (!line.startsWith('|') || line.includes('| ---') || line.includes('Tool ')) continue;
    const cells = line.split('|').map((c) => c.trim());
    // "| a | b | ... |" splits to ['', a, b, ..., '']
    if (cells.length !== 7 || cells[1] === undefined || cells[1] === 'Tool') continue;
    const rows = bySection.get(section) ?? [];
    rows.push({
      tool: cells[1] ?? '',
      effectClass: cells[2] ?? '',
      confirmation: cells[3] ?? '',
      retry: cells[4] ?? '',
      neverDoes: cells[5] ?? '',
    });
    bySection.set(section, rows);
  }
  return bySection;
}

function expectRowsMatchDoc(name: string, rows: readonly ToolContractRow[], doc: string): void {
  const tables = parseTables(doc);
  const docRows = [...tables.values()].flat();
  const byTool = new Map(docRows.map((r) => [r.tool, r]));
  const messages: string[] = [];
  for (const row of rows) {
    const dr = byTool.get(row.tool);
    if (dr === undefined) {
      messages.push(`${name}: ${row.tool} missing from the doc table`);
      continue;
    }
    if (dr.effectClass !== row.effectClass) {
      messages.push(
        `${name}: ${row.tool} effectClass doc=${dr.effectClass} table=${row.effectClass}`,
      );
    }
    if (dr.confirmation !== row.confirmation) {
      messages.push(
        `${name}: ${row.tool} confirmation doc=${dr.confirmation} table=${row.confirmation}`,
      );
    }
    if (dr.retry !== row.retry) {
      messages.push(
        `${name}: ${row.tool} retry drifted\n  doc:   ${dr.retry}\n  table: ${row.retry}`,
      );
    }
    if (dr.neverDoes !== row.neverDoes) {
      messages.push(
        `${name}: ${row.tool} neverDoes drifted\n  doc:   ${dr.neverDoes}\n  table: ${row.neverDoes}`,
      );
    }
  }
  expect(messages, `contract doc drifted from the shared table:\n${messages.join('\n')}`).toEqual(
    [],
  );
}

describe('docs/mcp-write-contract.md matches the contract table (P15 finding 4)', () => {
  const doc = readFileSync(DOC, 'utf8');

  it('renders every TOOL_CONTRACTS row with identical cells', () => {
    expectRowsMatchDoc('base', TOOL_CONTRACTS, doc);
  });

  it('renders every BRIDGE_TOOL_CONTRACTS row with identical cells', () => {
    expectRowsMatchDoc('bridge', BRIDGE_TOOL_CONTRACTS, doc);
  });

  it('has no extra tool rows beyond the two tables', () => {
    const docRows = [...parseTables(doc).values()].flat();
    const known = new Set([...TOOL_CONTRACTS, ...BRIDGE_TOOL_CONTRACTS].map((r) => r.tool));
    const extra = docRows.map((r) => r.tool).filter((t) => !known.has(t));
    expect(extra).toEqual([]);
  });
});
