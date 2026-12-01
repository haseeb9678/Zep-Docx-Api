/*
  Warnings:

  - You are about to drop the column `user_id` on the `auth_identities` table. All the data in the column will be lost.
  - Added the required column `userId` to the `auth_identities` table without a default value. This is not possible if the table is not empty.

*/
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuthProvider" ADD VALUE 'GOOGLE';
ALTER TYPE "AuthProvider" ADD VALUE 'GITHUB';
ALTER TYPE "AuthProvider" ADD VALUE 'MICROSOFT';

-- DropForeignKey
ALTER TABLE "auth_identities" DROP CONSTRAINT "auth_identities_user_id_fkey";

-- DropIndex
DROP INDEX "auth_identities_user_id_provider_key";

-- AlterTable
ALTER TABLE "auth_identities" DROP COLUMN "user_id",
ADD COLUMN     "userId" UUID NOT NULL,
ALTER COLUMN "provider_subject" SET DATA TYPE TEXT,
ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMP(3),
ALTER COLUMN "updated_at" SET DATA TYPE TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "auth_identities_userId_idx" ON "auth_identities"("userId");

-- AddForeignKey
ALTER TABLE "auth_identities" ADD CONSTRAINT "auth_identities_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
