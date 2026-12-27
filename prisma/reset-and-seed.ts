import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import pg from "pg";

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DIRECT_URL or DATABASE_URL must be set to reset and seed the database");
}

function resolveSchemaName(url: string): string {
  try {
    return new URL(url).searchParams.get("schema") || "public";
  } catch {
    return "public";
  }
}

const pool = new pg.Pool({ connectionString });
const adapter = new PrismaPg(pool, { schema: resolveSchemaName(connectionString) });
const prisma = new PrismaClient({ adapter });

async function main(): Promise<void> {
  const argEmail = process.argv[2]?.trim().toLowerCase();
  const envEmail = process.env.RESET_USER_EMAIL?.trim().toLowerCase();
  const preserveEmail = argEmail || envEmail || null;

  await prisma.$transaction(
    async (tx) => {
      // Delete in foreign-key dependency order (RiskAlert/Transaction/ExceptionRecord -> RawEmail -> IngestionBatch)
      await tx.riskAlert.deleteMany();
      await tx.transaction.deleteMany();
      await tx.exceptionRecord.deleteMany();
      await tx.rawEmail.deleteMany();
      await tx.ingestionBatch.deleteMany();
      await tx.auditLog.deleteMany();
      await tx.accountRegistry.deleteMany();
      await tx.refreshToken.deleteMany();

      if (preserveEmail) {
        await tx.user.deleteMany({
          where: { email: { not: preserveEmail } },
        });
      } else {
        await tx.user.deleteMany();
      }

      const passwordHash = await bcrypt.hash("ArkTreasury2026!", 10);

      const operator = await tx.user.upsert({
        where: { email: "operator@arktreasury.example" },
        update: {
          passwordHash,
          fullName: "Treasury Operator",
          role: "OPERATOR",
          isVerified: true,
        },
        create: {
          email: "operator@arktreasury.example",
          passwordHash,
          fullName: "Treasury Operator",
          role: "OPERATOR",
          isVerified: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: operator.id,
          actorEmail: operator.email,
          action: "USER_SIGNUP",
          entityType: "User",
          entityId: operator.id,
          metadataJson: { source: "seed", organizationName: "Ark Treasury" },
        },
      });

      if (preserveEmail && preserveEmail !== "operator@arktreasury.example") {
        const preservedUser = await tx.user.findUnique({
          where: { email: preserveEmail },
          select: { id: true, email: true },
        });
        if (preservedUser) {
          await tx.auditLog.create({
            data: {
              actorId: preservedUser.id,
              actorEmail: preservedUser.email,
              action: "USER_SIGNUP",
              entityType: "User",
              entityId: preservedUser.id,
              metadataJson: { source: "reset-and-seed", organizationName: "Ark Treasury" },
            },
          });
        }
      }

      const openingDate = new Date("2026-12-21T00:00:00+01:00");

      await tx.accountRegistry.createMany({
        data: [
          {
            entityName: "Alpha Commodities",
            bankName: "Bank A",
            senderDomains: ["bank-a.example"],
            accountMask: "*1234",
            aliases: ["1234", "*1234", "******1234"],
            currency: "NGN",
            openingBalance: "8000000.00",
            openingBalanceAsOf: openingDate,
            liquidityFloor: "2000000.00",
            largeOutgoingThreshold: "5000000.00",
          },
          {
            entityName: "Horizon Trading",
            bankName: "Bank B",
            senderDomains: ["bank-b.example"],
            accountMask: "*5678",
            aliases: ["5678", "*5678", "**5678"],
            currency: "NGN",
            openingBalance: "15000000.00",
            openingBalanceAsOf: openingDate,
            liquidityFloor: "5000000.00",
            largeOutgoingThreshold: "10000000.00",
          },
        ],
      });
    },
    { timeout: 60_000 },
  );

  console.log(
    preserveEmail
      ? `Database reset and re-seeded (preserved user: ${preserveEmail}).`
      : "Database reset and re-seeded (operator@arktreasury.example, Alpha Commodities *1234, Horizon Trading *5678).",
  );
}

main()
  .catch((error: unknown) => {
    console.error("Reset and seed failed", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
