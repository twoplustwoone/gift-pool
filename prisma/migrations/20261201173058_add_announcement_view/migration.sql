-- CreateTable
CREATE TABLE "AnnouncementView" (
    "userId" TEXT NOT NULL,
    "announcementId" TEXT NOT NULL,
    "seenAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissedAt" DATETIME,
    "ctaClickedAt" DATETIME,

    PRIMARY KEY ("userId", "announcementId"),
    CONSTRAINT "AnnouncementView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
