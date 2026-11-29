-- CreateTable
CREATE TABLE "WishlistItemTransition" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "wishlistItemId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" DATETIME,
    "finalizedAt" DATETIME,
    CONSTRAINT "WishlistItemTransition_wishlistItemId_fkey" FOREIGN KEY ("wishlistItemId") REFERENCES "WishlistItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WishlistClaimRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "wishlistItemId" TEXT NOT NULL,
    "claimedByUserId" TEXT NOT NULL,
    "claimedAt" DATETIME NOT NULL,
    "endedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedBy" TEXT NOT NULL,
    "transitionId" TEXT NOT NULL,
    "giverConfirmed" TEXT,
    "giverConfirmedAt" DATETIME,
    "outcomeFeedback" TEXT,
    CONSTRAINT "WishlistClaimRecord_wishlistItemId_fkey" FOREIGN KEY ("wishlistItemId") REFERENCES "WishlistItem" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WishlistClaimRecord_claimedByUserId_fkey" FOREIGN KEY ("claimedByUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WishlistClaimRecord_transitionId_fkey" FOREIGN KEY ("transitionId") REFERENCES "WishlistItemTransition" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "WishlistItemTransition_finalizedAt_undoneAt_createdAt_idx" ON "WishlistItemTransition"("finalizedAt", "undoneAt", "createdAt");

-- CreateIndex
CREATE INDEX "WishlistItemTransition_wishlistItemId_createdAt_idx" ON "WishlistItemTransition"("wishlistItemId", "createdAt");

-- CreateIndex
CREATE INDEX "WishlistClaimRecord_wishlistItemId_endedAt_idx" ON "WishlistClaimRecord"("wishlistItemId", "endedAt");

-- CreateIndex
CREATE INDEX "WishlistClaimRecord_claimedByUserId_idx" ON "WishlistClaimRecord"("claimedByUserId");
