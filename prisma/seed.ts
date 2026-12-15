import "dotenv/config";
import { db } from "../src/lib/db";
import { CURRENCIES } from "../src/lib/reference-data";

async function main() {
  for (const c of CURRENCIES) {
    await db.currency.upsert({
      where: { code: c.code },
      update: { name: c.name, symbol: c.symbol, decimals: c.decimals ?? 2 },
      create: { code: c.code, name: c.name, symbol: c.symbol, decimals: c.decimals ?? 2 },
    });
  }
  console.log(`Seeded ${CURRENCIES.length} currencies`);
}

main().finally(() => db.$disconnect());
