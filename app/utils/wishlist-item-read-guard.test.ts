/**
 * @vitest-environment node
 *
 * A wishlist item the owner no longer wants is soft-deleted (status
 * REMOVED) while a claim or a pool still points at it. To its owner and
 * their friends it must look exactly like a deleted item, or the soft delete
 * leaks that someone claimed it. This test fails when a WishlistItem read
 * could return a REMOVED row without saying so.
 *
 * A read passes when its argument contains `visibleWishlistItemWhere`, filters
 * on a literal `status: 'ACTIVE'` or `'ARCHIVED'` (both exclude REMOVED), or
 * sits under a `// includes-removed-wishlist-items: <reason>` marker. The
 * marker is for code that must still see removed items, such as claim
 * settlement and admin totals.
 *
 * To-one relation selects (`giftIdea.wishlistItem`, `wishlistClaim.wishlistItem`)
 * are not scanned. Prisma cannot filter them, and both parents are the
 * records that keep a removed item alive.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOTS = ['app', 'server'].map((dir) =>
  path.resolve(__dirname, '../..', dir),
);
const REPO_ROOT = path.resolve(__dirname, '../..');

const MODEL_READ =
  /\.wishlistItem\.(findUnique|findUniqueOrThrow|findFirst|findFirstOrThrow|findMany|count|aggregate|groupBy)\(/g;
const RELATION_READ = /\bwishlistItems:\s*\{/g;
const PASSES = [
  /\bvisibleWishlistItemWhere\b/,
  /status:\s*'(ACTIVE|ARCHIVED)'/,
];
const MARKER = /^\/\/ includes-removed-wishlist-items: \S/;

function collectSourceFiles(dir: string): Array<string> {
  const files: Array<string> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      files.push(...collectSourceFiles(fullPath));
    } else if (
      /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name)
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

function balancedFrom(source: string, openIndex: number): string {
  const open = source[openIndex]!;
  const close = open === '(' ? ')' : '}';
  let depth = 0;
  for (let i = openIndex; i < source.length; i++) {
    if (source[i] === open) depth++;
    else if (source[i] === close && --depth === 0)
      return source.slice(openIndex, i + 1);
  }
  return source.slice(openIndex);
}

function markedAbove(lines: Array<string>, lineIndex: number): boolean {
  for (let i = lineIndex - 1; i >= 0; i--) {
    const text = lines[i]!.trim();
    if (text === '') continue;
    return MARKER.test(text);
  }
  return false;
}

function findUnguardedWishlistItemReads(
  source: string,
): Array<{ line: number; snippet: string }> {
  const lines = source.split('\n');
  const offenders: Array<{ line: number; snippet: string }> = [];
  for (const pattern of [MODEL_READ, RELATION_READ]) {
    for (const match of source.matchAll(pattern)) {
      const openIndex = match.index + match[0].length - 1;
      const argument = balancedFrom(source, openIndex);
      if (PASSES.some((pass) => pass.test(argument))) continue;
      const lineIndex = source.slice(0, match.index).split('\n').length - 1;
      if (markedAbove(lines, lineIndex)) continue;
      offenders.push({
        line: lineIndex + 1,
        snippet: lines[lineIndex]!.trim(),
      });
    }
  }
  return offenders;
}

describe('WishlistItem read guard', () => {
  it('flags an unfiltered read and accepts each way of passing', () => {
    expect(
      findUnguardedWishlistItemReads(
        `prisma.wishlistItem.findMany({ where: { ownerId } })`,
      ),
    ).toHaveLength(1);
    expect(
      findUnguardedWishlistItemReads(
        `select: { wishlistItems: { select: { id: true } } }`,
      ),
    ).toHaveLength(1);
    expect(
      findUnguardedWishlistItemReads(
        `prisma.wishlistItem.findMany({ where: { ownerId, ...visibleWishlistItemWhere } })`,
      ),
    ).toEqual([]);
    expect(
      findUnguardedWishlistItemReads(
        `tx.wishlistItem.count({ where: { status: 'ACTIVE' } })`,
      ),
    ).toEqual([]);
    expect(
      findUnguardedWishlistItemReads(
        `// includes-removed-wishlist-items: settles pools\n  tx.wishlistItem.findUnique({ where: { id } })`,
      ),
    ).toEqual([]);
    expect(
      findUnguardedWishlistItemReads(
        `// includes-removed-wishlist-items:\n  tx.wishlistItem.findUnique({ where: { id } })`,
      ),
    ).toHaveLength(1);
  });

  it('every read in app/ and server/ hides REMOVED items or says why it does not', () => {
    const offenders = ROOTS.flatMap(collectSourceFiles).flatMap((file) =>
      findUnguardedWishlistItemReads(fs.readFileSync(file, 'utf8')).map(
        (o) => `  ${path.relative(REPO_ROOT, file)}:${o.line}  ${o.snippet}`,
      ),
    );
    if (offenders.length > 0) {
      throw new Error(
        `Found ${offenders.length} WishlistItem read(s) that can return REMOVED items:\n${offenders.join('\n')}\n\n` +
          'Add `...visibleWishlistItemWhere` from app/utils/wishlist.ts to the where clause, ' +
          'or mark the line above with `// includes-removed-wishlist-items: <reason>` if this ' +
          'read must still see items the owner removed.',
      );
    }
    expect(offenders).toEqual([]);
  });
});
