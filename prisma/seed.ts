import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import pg from "pg";

const connectionString = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DIRECT_URL or DATABASE_URL must be set to seed the database");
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
  const passwordHash = await bcrypt.hash("ArkTreasury2026!", 10);

  const operator = await prisma.user.upsert({
    where: { email: "operator@arktreasury.example" },
    update: {
      passwordHash,
      fullName: "Treasury Operator",
    },
    create: {
      email: "operator@arktreasury.example",
      passwordHash,
      fullName: "Treasury Operator",
      role: "OPERATOR",
    },
  });

  const hasSignupLog = await prisma.auditLog.findFirst({
    where: { actorId: operator.id, action: "USER_SIGNUP" },
    select: { id: true },
  });

  if (!hasSignupLog) {
    await prisma.auditLog.create({
      data: {
        actorId: operator.id,
        actorEmail: operator.email,
        action: "USER_SIGNUP",
        entityType: "User",
        entityId: operator.id,
        metadataJson: { source: "seed", organizationName: "Ark Treasury" },
      },
    });
  }

  const openingDate = new Date("2026-12-21T00:00:00+01:00");

  await prisma.accountRegistry.upsert({
    where: {
      bankName_accountMask: {
        bankName: "Bank A",
        accountMask: "*1234",
      },
    },
    update: {
      entityName: "Alpha Commodities",
      senderDomains: ["bank-a.example"],
      aliases: ["1234", "*1234", "******1234"],
      currency: "NGN",
      openingBalance: "8000000.00",
      openingBalanceAsOf: openingDate,
      liquidityFloor: "2000000.00",
      largeOutgoingThreshold: "5000000.00",
    },
    create: {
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
  });

  await prisma.accountRegistry.upsert({
    where: {
      bankName_accountMask: {
        bankName: "Bank B",
        accountMask: "*5678",
      },
    },
    update: {
      entityName: "Horizon Trading",
      senderDomains: ["bank-b.example"],
      aliases: ["5678", "*5678", "**5678"],
      currency: "NGN",
      openingBalance: "15000000.00",
      openingBalanceAsOf: openingDate,
      liquidityFloor: "5000000.00",
      largeOutgoingThreshold: "10000000.00",
    },
    create: {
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
  });

  console.log(
    "Seed completed: operator@arktreasury.example, Alpha Commodities (*1234), Horizon Trading (*5678)",
  );
}

main()
  .catch((error: unknown) => {
    console.error("Seed failed", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
