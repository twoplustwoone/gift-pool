-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_WishlistItemTransition" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "wishlistItemId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" TEXT NOT NULL,
    "previousId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" DATETIME,
    "finalizedAt" DATETIME,
    CONSTRAINT "WishlistItemTransition_wishlistItemId_fkey" FOREIGN KEY ("wishlistItemId") REFERENCES "WishlistItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WishlistItemTransition_previousId_fkey" FOREIGN KEY ("previousId") REFERENCES "WishlistItemTransition" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_WishlistItemTransition" ("createdAt", "finalizedAt", "fromStatus", "id", "kind", "undoneAt", "wishlistItemId") SELECT "createdAt", "finalizedAt", "fromStatus", "id", "kind", "undoneAt", "wishlistItemId" FROM "WishlistItemTransition";
DROP TABLE "WishlistItemTransition";
ALTER TABLE "new_WishlistItemTransition" RENAME TO "WishlistItemTransition";
CREATE INDEX "WishlistItemTransition_finalizedAt_undoneAt_createdAt_idx" ON "WishlistItemTransition"("finalizedAt", "undoneAt", "createdAt");
CREATE INDEX "WishlistItemTransition_wishlistItemId_createdAt_idx" ON "WishlistItemTransition"("wishlistItemId", "createdAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
